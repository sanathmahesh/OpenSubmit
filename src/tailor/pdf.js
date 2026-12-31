// Makes the PDF, with the same Chrome that fills in the forms. The look comes from career-ops (MIT, see src/vendor/career-ops).
import fs from 'node:fs';
import { chromium } from 'playwright-core';

const style = (name) => fs.readFileSync(new URL(`../vendor/career-ops/templates/${name}`, import.meta.url), 'utf8').match(/<style>([\s\S]*?)<\/style>/)[1].replace('{{PAGE_WIDTH}}', '100%');
const x = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const join = (list, by = ', ') => list.filter(Boolean).join(by);
const nameOf = (p) => join([p.first_name, p.last_name], ' ');
const link = (u) => { const s = String(u || '').trim(); return s ? `<a href="${x(/^https?:/i.test(s) ? s : `https://${s}`)}">${x(s.replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, ''))}</a>` : ''; };
const contact = (p) => [p.phone && `<span>${x(p.phone)}</span>`, p.email && `<a href="mailto:${x(p.email)}">${x(p.email)}</a>`, link(p.linkedin), link(p.github), link(p.website), join([p.city, p.state]) && `<span>${x(join([p.city, p.state]))}</span>`].filter(Boolean);
const page = (css, body) => `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><style>${css}</style></head><body>${body}</body></html>`;
const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const when = (d) => { const m = /^(\d\d)\/(\d{4})$/.exec(d || ''); return m ? `${MONTH[m[1] - 1]} ${m[2]}` : /YYYY/.test(d || '') ? '' : d; };
const dates = (r) => x(join([when(r.from), when(r.to)], ' – '));

export function resumeHtml(doc, p) {
  const ul = (ls) => (ls.length ? `<ul>${ls.map((l) => `<li>${x(l.text)}</li>`).join('')}</ul>` : '');
  const section = (t, body) => (body ? `<div class="section"><div class="section-title">${x(t)}</div>${body}</div>` : '');
  const work = section('Experience', doc.jobs.map((j) => `<div class="job"><div class="job-header"><span class="job-company">${x(j.company)}</span><span class="job-period">${dates(j)}</span></div><div class="job-role">${x(j.title)}</div><div class="job-location">${x(j.location)}</div>${ul(j.lines)}</div>`).join(''));
  const school = section('Education', doc.schools.map((e) => `<div class="edu-item"><div class="edu-header"><span class="edu-title">${x(e.school)}</span><span class="edu-year">${dates(e)}</span></div><div class="edu-org">${x(join([join([e.degree, e.field], squeeze(e.degree, e.field)), e.gpa && `GPA ${e.gpa}`]))}</div>${e.lines.map((l) => `<div class="edu-desc">${x(l.text)}</div>`).join('')}</div>`).join(''));
  const other = (s) => section(s.title, s.entries.map((e) => (s.kind === 'entries' && !s.fixed
    ? `<div class="project"><div class="project-title">${x(e.title?.text)}</div>${ul(e.lines)}</div>`
    : e.lines.map((l) => `<div class="skill-item">${x(l.text).replace(/^([^:]{2,40}:)(?=\s)/, '<b>$1</b>')}</div>`).join(''))).join(''));
  const summary = doc.summary.length ? section('Summary', `<div class="summary-text">${x(doc.summary.map((s) => s.text).join(' '))}</div>`) : doc.sections.filter((s) => s.kind === 'summary').map(other).join('');
  const css = `${style('cv-template.jake.html')}\n.project ul{padding-left:15px;margin-top:2px}`;
  return page(css, `<div class="page"><div class="header"><h1>${x(nameOf(p))}</h1><div class="contact-row">${contact(p).join('')}</div></div>${summary}${doc.educationFirst ? school + work : work + school}${doc.sections.filter((s) => s.kind !== 'summary').map(other).join('')}</div>`);
}
const squeeze = (degree, field) => (!degree || !field || /\bof$/i.test(degree.trim()) ? ' ' : ' in ');

export function letterHtml(text, p) {
  const date = new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
  return page(`${style('cover-letter-template.html')}\nbody{font-size:11pt} p{white-space:pre-line}`, `<div class="name">${x(nameOf(p))}</div><div class="contact">${contact(p).join(' | ')}</div><hr class="divider"><div class="dateline">${date}</div>${text.split('\n\n').map((t) => `<p>${x(t)}</p>`).join('')}`);
}

export async function writePdf(html, file, { country = '', scale = 1 } = {}) {
  const b = await chromium.launch({ headless: true, ...(process.env.OPENSUBMIT_CHROME ? { executablePath: process.env.OPENSUBMIT_CHROME } : { channel: 'chrome' }) });
  try {
    const page = await (await b.newContext({ javaScriptEnabled: false, offline: true })).newPage();
    await page.setContent(html);
    const buf = await page.pdf({ format: !country || /^(us|usa|united states|canada|mexico)/i.test(country) ? 'Letter' : 'A4', scale, printBackground: true });
    fs.writeFileSync(file, buf, { mode: 0o600 });
  } finally { await b.close(); }
}
