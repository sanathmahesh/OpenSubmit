// A small page on the person's own computer. It shows resumes and answers, so nothing else may read it:
// it listens only on this computer, and every request for data needs a key that other websites can't get.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { decide, toCheck } from '../answers.js';
import { sentences } from '../results.js';
import { addApplication, details, fileOf, list, questions, runs, setStatus, STATUSES } from './data.js';

const asset = (n) => fs.readFileSync(new URL(n, import.meta.url));
const PAGES = { '/': ['page.html', 'text/html; charset=utf-8'], '/page.js': ['page.js', 'text/javascript; charset=utf-8'], '/page.css': ['page.css', 'text/css; charset=utf-8'] };
const HEADERS = {
  'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src blob:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY', 'referrer-policy': 'no-referrer',
  'cross-origin-resource-policy': 'same-origin', 'cross-origin-opener-policy': 'same-origin',
};
const newKey = () => crypto.randomBytes(32).toString('base64url');
const body = (req) => new Promise((done, fail) => {
  let s = ''; req.setEncoding('utf8');
  req.on('data', (c) => { s += c; if (s.length > 20000) { fail(new Error('too long')); req.destroy(); } });
  req.on('end', () => { try { const v = JSON.parse(s); if (!v || typeof v !== 'object') throw new Error('not an object'); done(v); } catch { fail(new Error('not JSON')); } }); req.on('error', fail);
});

export async function startTracker() {
  const links = new Set(); // each works once, so one left in the browser's history is worthless
  const keys = new Set(); // one per open page. Not a cookie: those would also be sent to other programs on this computer
  let host = '';
  const answer = async (req, res) => {
    const send = (code, v, type = 'application/json; charset=utf-8', more = {}) => { res.writeHead(code, { ...HEADERS, 'content-type': type, ...more }); res.end(Buffer.isBuffer(v) ? v : JSON.stringify(v)); };
    const no = (code, message) => send(code, { message });
    // A website can point its own name at this computer. The browser then still sends that name here, so it is refused.
    if (req.headers.host !== host) return no(403, 'Not allowed');
    if (req.headers.origin && req.headers.origin !== `http://${host}`) return no(403, 'Not allowed');
    const u = new URL(req.url, `http://${host}`);
    if (req.method === 'GET' && Object.hasOwn(PAGES, u.pathname)) return send(200, asset(PAGES[u.pathname][0]), PAGES[u.pathname][1]); // no data in these
    if (!['same-origin', undefined].includes(req.headers['sec-fetch-site'])) return no(403, 'Not allowed');
    if (req.method === 'POST' && !/^application\/json\b/.test(req.headers['content-type'] || '')) return no(415, 'Not allowed');
    if (req.method === 'POST' && u.pathname === '/api/start') {
      const { link } = await body(req);
      if (!links.delete(link)) return no(401, 'This link was already used.');
      const key = newKey(); keys.add(key); return send(200, { key });
    }
    if (!keys.has(req.headers['x-opensubmit-key'])) return no(401, 'This page is no longer connected.');
    const q = u.searchParams; const at = `${req.method} ${u.pathname}`;
    if (at === 'GET /api/list') {
      const f = await facts();
      return send(200, { applications: list(), questions: questions().map((x) => ({ ...x, keep_for: (x.once && f?.keepable?.(x.question)?.country) || '' })), runs: runs(), to_check: toCheck(), results: sentences(), statuses: STATUSES, can_answer: !!f?.answerQuestion });
    }
    if (at === 'GET /api/application') { const d = details(q.get('id')); return d ? send(200, { ...d, resume: await resumeOf(d) }) : no(404, 'Not found'); }
    if (at === 'GET /api/file') {
      const f = fileOf(q.get('id'), q.get('name')); if (!f) return no(404, 'Not found');
      return send(200, fs.readFileSync(f), path.extname(f) === '.png' ? 'image/png' : 'application/octet-stream', { 'content-disposition': 'attachment' });
    }
    if (at === 'POST /api/status') { const b = await body(req); const r = setStatus(String(b.id), { status: b.status, note: b.note }); return send(r.saved ? 200 : 400, r); }
    if (at === 'POST /api/resume') {
      const b = await body(req); const d = details(String(b.id));
      if (!d || !(await resumeOf(d))?.names) return no(400, 'The resume can only be changed before the application is sent.');
      const r = await (await import('../tailor/library.js')).changeChoice(d.folder, String(b.name), 'you'); return r.saved ? send(200, r) : no(400, r.message);
    }
    if (at === 'POST /api/add') { const { url, title, company, status, on } = await body(req); const r = addApplication({ url, title, company, status, on }); return send(r.saved ? 200 : 400, r); }
    if (at === 'POST /api/check') { const { id, ok, answer, was } = await body(req); const r = decide(String(id), { ok: ok === true, answer, was }); return send(r.saved ? 200 : 400, r); }
    if (at === 'POST /api/answer') {
      const { id, value, keep } = await body(req); const text = String(value ?? '').trim();
      if (!text || !questions().some((x) => x.id === id)) return no(400, text ? 'That question is no longer open.' : 'Type an answer first.');
      const r = await (await facts())?.answerQuestion(id, text, { keep: keep === true }); return r?.saved ? send(200, { saved: true }) : no(400, r?.message || 'The answer was not saved. Tell it to your AI instead.');
    }
    return no(404, 'Not found');
  };
  const server = http.createServer((req, res) => { answer(req, res).catch((e) => { if (!res.headersSent) res.writeHead(400, { ...HEADERS, 'content-type': 'application/json' }); res.end(JSON.stringify({ message: e.message.split('\n')[0] })); }); });
  await new Promise((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', ok); });
  host = `127.0.0.1:${server.address().port}`;
  return {
    server, host,
    link: () => { const k = newKey(); links.add(k); return `http://${host}/#${k}`; }, // the part after # is never sent over the network
    stop: () => { server.close(); server.closeAllConnections(); },
  };
}

export function openFolder(dir) {
  if (process.env.OPENSUBMIT_HEADLESS) return Promise.resolve(false);
  return start(process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer.exe' : 'xdg-open', [dir], process.platform === 'win32'); // Explorer says it failed even when it worked
}
// Opens the person's normal browser, never the Chrome window OpenSubmit works in.
export function openBrowser(url) {
  if (process.env.OPENSUBMIT_HEADLESS) return Promise.resolve(false);
  const [cmd, args] = process.platform === 'darwin' ? ['open', [url]] : process.platform === 'win32' ? ['rundll32', ['url.dll,FileProtocolHandler', url]] : ['xdg-open', [url]];
  return start(cmd, args);
}
function start(cmd, args, anyExit = false) {
  return new Promise((done) => {
    const p = spawn(cmd, args, { stdio: 'ignore', detached: true, windowsHide: true });
    p.once('error', () => done(false)); p.once('exit', (c) => done(anyExit || c === 0)); p.unref();
    setTimeout(() => done(true), 3000).unref();
  });
}

// Which resume this application uses, and the others while it can still be changed.
async function resumeOf(d) {
  if (!d.folder) return null;
  const { choiceOf, library } = await import('../tailor/library.js');
  const c = choiceOf(d.folder); if (!c) return null;
  const open = ['unfinished', 'ready', 'refused'].includes(d.status);
  return { using: c.name, by: c.by, why: c.why, ...(open ? { names: (await library()).resumes.map((r) => r.name) } : {}) };
}

// Answers typed on the page are the person's own words. The part that keeps them may not be installed yet.
const facts = () => import('../facts.js').catch((e) => { if (e.code === 'ERR_MODULE_NOT_FOUND') return null; throw e; });

let running;
export async function showTracker(open = openBrowser) {
  running ||= startTracker().then((t) => { t.server.unref(); return t; }).catch((e) => { running = null; throw e; });
  return open((await running).link());
}

export async function trackerCommand(say) {
  const t = await startTracker();
  const show = async () => { const link = t.link(); const ok = await openBrowser(link); say(`${ok ? 'Your applications are open in your browser. If you don\'t see them, open' : 'Open'} this link. It works once:\n${link}`); };
  await show();
  say('\nThe page works until you close this. Press Enter for a new link, or Ctrl+C to close.');
  if (process.stdin.isTTY) { const { createInterface } = await import('node:readline'); createInterface({ input: process.stdin }).on('line', show).on('close', () => process.exit(0)); }
  return new Promise(() => {});
}
