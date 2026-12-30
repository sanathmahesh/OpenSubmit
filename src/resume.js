// Reads the words out of a resume file. No AI here, and nothing leaves the computer.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// People drag files into the terminal, so paths arrive quoted, with "\ " for spaces, or starting with ~.
export const cleanPath = (p) => {
  let s = String(p || '').trim().replace(/^(['"])(.*)\1$/, '$2');
  if (process.platform !== 'win32') s = s.replace(/\\(.)/g, '$1');
  if (/^~(?=$|[\\/])/.test(s)) s = path.join(os.homedir(), s.slice(1));
  return s && path.resolve(s);
};

const unXml = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(n)).replace(/&amp;/g, '&');

async function readPdf(buf) {
  const { getDocumentProxy, extractText, extractLinks } = await import('unpdf');
  const pdf = await getDocumentProxy(new Uint8Array(buf));
  const { text } = await extractText(pdf, { mergePages: false });
  const { links } = await extractLinks(pdf).catch(() => ({ links: [] }));
  return { text: text.join('\n'), links: links.flat() };
}

// A .docx is a zip of XML. The words are in w:t tags, one w:p per line.
async function readDocx(buf) {
  const { unzipSync, strFromU8 } = await import('fflate');
  const files = unzipSync(new Uint8Array(buf), { filter: (f) => /^word\/(document|header\d*|footer\d*|_rels\/document\.xml)\.(xml|rels)$/.test(f.name) && f.originalSize < 20e6 });
  const part = (n) => (files[n] ? strFromU8(files[n]) : '');
  const words = (xml) => xml.split(/<\/w:p>/).map((p) => unXml([...p.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:(tab|br|cr)\b[^>]*\/>/g)].map((m) => (m[2] ? (m[2] === 'tab' ? '\t' : '\n') : m[1])).join(''))).filter((l) => l.trim()).join('\n');
  const heads = Object.keys(files).filter((n) => /header/.test(n)).map((n) => words(part(n)));
  const links = [...part('word/_rels/document.xml.rels').matchAll(/Target="((?:https?|mailto):[^"]+)"/g)].map((m) => unXml(m[1]));
  return { text: [...heads, words(part('word/document.xml'))].filter(Boolean).join('\n'), links };
}

export async function readResume(file) {
  const p = cleanPath(file);
  if (!p) throw new Error('Which resume? Give the full path to the file.');
  if (!fs.existsSync(p) || !fs.statSync(p).isFile()) throw new Error(`No file at ${p}`);
  if (fs.statSync(p).size > 20e6) throw new Error(`${p} is over 20 MB, which is too big for a resume`);
  const ext = path.extname(p).toLowerCase();
  const buf = fs.readFileSync(p);
  let r;
  try {
    if (ext === '.pdf') r = await readPdf(buf);
    else if (ext === '.docx') r = await readDocx(buf);
    else if (ext === '.txt' || ext === '.md') r = { text: buf.toString('utf8'), links: [] };
  } catch (e) { throw new Error(`Could not read ${path.basename(p)}: ${e.message.split('\n')[0]}`); }
  if (!r) throw new Error(`Can't read ${ext || 'this kind of'} files. Save the resume as a PDF or .docx.`);
  const text = r.text.replace(/\u0000/g, '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  if (text.replace(/\s/g, '').length < 40) throw new Error(`${path.basename(p)} has no readable text, so it may be a scan or a picture. Export it from Word or Google Docs as a PDF instead.`);
  return { path: p, text, links: [...new Set(r.links)] };
}
