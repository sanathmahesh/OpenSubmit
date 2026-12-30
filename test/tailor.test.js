import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'opensubmit-tailor-'));
process.env.OPENSUBMIT_HOME = dir; process.env.OPENSUBMIT_HEADLESS = '1';
const { Harness } = await import('../src/harness.js');
const store = await import('../src/store.js');
const { readResume } = await import('../src/resume.js');
const { outline, applyEdits } = await import('../src/tailor/resume.js');
const { tailorResume, coverLetter } = await import('../src/tailor/documents.js');
const { tailorLocally } = await import('../src/tailor/local.js');

// A made-up person. Never put a real resume in here.
const RESUME = `Asha Rao
asha@example.com | 412-555-0100 | Pittsburgh, Pennsylvania
Experience
Software Engineer Intern, Acme Robotics, Pittsburgh, PA May 2026 – Aug 2026
- Built a scheduling service in Go that cut dispatch time by 30%
- Helped move 40 reports from cron jobs to Airflow
- Wrote the on-call guide used by three teams
Education
Carnegie Mellon University, Master of Information Systems, 2025 – 2026
Coursework: Distributed Systems, Databases
Projects
Bus Tracker
- Built a live map in React for 200 riders
Recipe Finder
- Made a search page in Python
Skills
Languages: Go, Python, SQL
Tools: Docker, Airflow, PostgreSQL`;
const profile = { first_name: 'Asha', last_name: 'Rao', email: 'asha@example.com', phone: '412-555-0100', city: 'Pittsburgh', state: 'Pennsylvania', country: 'United States of America', resume: path.join(dir, 'resume.txt'),
  work: [{ title: 'Software Engineer Intern', company: 'Acme Robotics', location: 'Pittsburgh, PA', from: '05/2026', to: '08/2026', description: 'Built a scheduling service in Go that cut dispatch time by 30%\nHelped move 40 reports from cron jobs to Airflow\nWrote the on-call guide used by three teams' }],
  education: [{ school: 'Carnegie Mellon University', degree: 'Master', field: 'Information Systems', from: '2025', to: '2026' }] };
const JOB = `<title>Data Engineer</title><script type="application/ld+json">{"@type":"JobPosting","hiringOrganization":{"name":"Globex"},"description":"&lt;p&gt;Globex moves reports to Airflow and Kubernetes. ${'We care about reliable data pipelines. '.repeat(6)}&lt;/p&gt;"}</script>
<h1>Data Engineer</h1><button type=button id=go>Apply</button><form id=application-form></form><script>go.onclick=()=>{go.remove();document.querySelector('form').innerHTML='<div><label for=r>Resume/CV*</label><input id=r type=file required></div><div><label for=c>Cover Letter</label><textarea id=c></textarea></div><button type=submit>Submit application</button>'}</script>`;
let h; let site; let url;
before(async () => {
  fs.writeFileSync(profile.resume, RESUME); store.saveProfile(profile);
  site = http.createServer((_, res) => res.setHeader('content-type', 'text/html; charset=utf-8').end(JOB)); await new Promise((r) => site.listen(0, '127.0.0.1', r));
  url = (n) => `http://127.0.0.1:${site.address().port}/jobs/${n}`;
  h = new Harness(); h.tailors = true;
});
after(async () => { await h.close(); site.close(); fs.rmSync(dir, { recursive: true, force: true }); });

const base = () => outline(profile, RESUME);
test('reads every part of the resume and says what it could not place', () => {
  const o = base();
  assert.deepEqual(o.jobs[0].lines.map((l) => l.id), ['w1.1', 'w1.2', 'w1.3']);
  assert.deepEqual(o.schools[0].lines.map((l) => l.text), ['Coursework: Distributed Systems, Databases']);
  assert.deepEqual(o.sections.map((s) => s.title), ['Projects', 'Skills']);
  assert.deepEqual(o.sections[0].entries.map((e) => e.title.text), ['Bus Tracker', 'Recipe Finder']);
  assert.deepEqual(o.not_placed, []);
  assert.deepEqual(outline({ ...profile, work: [] }, RESUME).not_placed.length > 0, true);
});

test('a line can only be reworded with its own facts, and stays under its own job', () => {
  const o = base();
  const r = applyEdits(o, { rewrites: { 'w1.1': 'Built a scheduling service in Go and Kubernetes', 'w1.2': 'Moved 40 reports to Airflow', w1: 'Senior Engineer', 'w1.3': 'Wrote the on-call guide used by three teams' } });
  assert.deepEqual(r.fix.map((f) => f.id), ['w1.1', 'w1.2', 'w1']);
  const ok = applyEdits(o, { rewrites: { 'w1.1': 'Cut dispatch time by 30% by building a scheduling service in Go' }, first: ['w1.2', 's2'], leave_out: ['s1.3'] });
  assert.deepEqual(ok.fix, []);
  assert.deepEqual(ok.doc.jobs[0].lines.map((l) => l.id), ['w1.2', 'w1.1', 'w1.3']);
  assert.deepEqual(ok.doc.sections.map((s) => s.title), ['Skills', 'Projects']);
  assert.deepEqual(ok.left_out, ['Made a search page in Python', 'Recipe Finder']);
});

test('light tailoring moves lines and never rewords them', () => {
  assert.equal(applyEdits(base(), { rewrites: { 'w1.1': 'Built a scheduling service in Go' } }, { mode: 'light' }).fix.length, 1);
  assert.equal(applyEdits(base(), { first: ['w1.3'] }, { mode: 'light' }).doc.jobs[0].lines[0].id, 'w1.3');
});

test('without bullet marks, a project title is never split from its lines', () => {
  const o = outline(profile, RESUME.replace(/^- /gm, ''));
  assert.ok(o.sections[0].fixed);
  assert.equal(applyEdits(o, { leave_out: [o.sections[0].entries[0].lines[0].id] }).fix.length, 1);
});

test('the whole way: tailor, show, approve, upload, log', async () => {
  assert.equal((await h.open(url(1))).state, 'form');
  let r = await h.autofill();
  assert.match(r.problems.find((p) => /resume/i.test(p.id)).why, /tailor_resume/);
  assert.match(r.problems.find((p) => /cover/i.test(p.id)).why, /cover_letter/);
  const m = await tailorResume(h);
  assert.match(m.job_post, /Globex moves reports to Airflow/);
  assert.equal((await tailorResume(h, { user_checked: true })).ready, false);
  assert.equal((await tailorResume(h, { rewrites: { 'w1.1': 'Led a scheduling platform in Go' } })).fix.length, 1);
  const shown = await tailorResume(h, { first: ['w1.2'], rewrites: { 'w1.1': 'Cut dispatch time by 30% by building a scheduling service in Go' }, summary: [{ from: 'w1.1', text: 'Built a scheduling service in Go' }] });
  assert.equal(shown.ready, false); assert.equal(shown.show_user.changed.length, 2);
  assert.equal((await h.autofill()).filled.length, 0, 'nothing goes in before the user says yes');
  const done = await tailorResume(h, { user_checked: true });
  assert.equal(path.basename(done.file), 'Asha_Rao_Resume.pdf');
  const { text } = await readResume(done.file);
  for (const want of ['Asha Rao', 'Acme Robotics', 'May 2026', 'Cut dispatch time by 30%', 'Coursework: Distributed Systems', 'Bus Tracker', 'Tools: Docker']) assert.ok(text.replace(/\s+/g, ' ').includes(want), want);
  assert.ok(text.indexOf('Helped move 40') < text.indexOf('Cut dispatch'));

  const bad = await coverLetter(h, { company: 'Initech', paragraphs: [[{ text: 'I have five years of Kubernetes experience.' }, { from: 'w1.2', text: 'At Acme Robotics, I moved 40 reports to Airflow.' }]] });
  assert.equal(bad.fix.length, 3);
  const letter = await coverLetter(h, { company: 'Globex', paragraphs: [[{ from: 'w1.2', text: 'At Acme Robotics, I helped move 40 reports from cron jobs to Airflow.' }], [{ text: 'I would like to help build reliable data pipelines at Globex.' }]] });
  assert.match(letter.show_user, /Data Engineer role at Globex/);
  await coverLetter(h, { user_checked: true });

  const other = path.join(dir, 'other.pdf'); fs.writeFileSync(other, 'x');
  const id = (await h.questions()).questions.find((q) => q.type === 'file').id;
  assert.match((await h.fill({ [id]: other })).problems[0].why, /Only the resume chosen/);
  r = await h.autofill();
  assert.deepEqual(r.problems, []); assert.equal(r.filled.length, 2);
  await h.next();
  const [rec] = store.listApplications();
  const page = Object.values(rec.pages).flat();
  assert.match(page.find((q) => /resume/i.test(q.question)).answer, /Asha_Rao_Resume\.pdf/);
  assert.equal(page.find((q) => /cover/i.test(q.question)).answered_by, 'your AI');
  assert.equal(rec.documents.resume.approved_by, 'you'); assert.equal(rec.documents.resume.changes.length, 2);
  assert.ok(fs.existsSync(rec.documents.cover_letter.file)); assert.ok(fs.existsSync(path.join(rec.dir, 'job-post.json')));
});

test('the original can be sent instead, and a copy stays with the record', async () => {
  await h.open(url(2));
  const r = await tailorResume(h, { use_original: true });
  assert.notEqual(r.file, profile.resume); assert.equal(path.basename(r.file), 'resume.txt');
  assert.ok((await h.autofill()).filled.some((i) => /resume/i.test(i)));
});

test('with review off it is used right away, but not when lines went missing', async () => {
  store.saveConfig({ tailoring_review: false });
  await h.open(url(3));
  assert.equal((await tailorResume(h, { first: ['w1.2'] })).ready, true);
  store.saveProfile({ ...profile, work: [] });
  await h.open(url(4));
  const r = await tailorResume(h, { first: ['s2'] });
  assert.equal(r.ready, false); assert.ok(r.show_user.not_carried_over.length);
  store.saveProfile(profile); store.saveConfig({ tailoring_review: true });
});

test('a local model that makes things up gets the original words back', async () => {
  await h.open(url(5)); const said = [];
  await tailorLocally(h, { say: (s) => said.push(s), ask: async () => 'y', think: async () => ({ first: ['w1.2', 'nope'], leave_out: [], rewrites: [{ id: 'w1.1', text: 'Led 50 engineers' }] }) });
  const d = h.log.rec.documents.resume;
  assert.equal(d.tailored, true); assert.deepEqual(d.changes, []);
  assert.match((await readResume(d.file)).text, /Built a scheduling service/);
});

test('switched off, the form gets the resume from the profile', async () => {
  store.saveConfig({ tailoring: 'off' });
  await h.open(url(6));
  assert.ok((await h.autofill()).filled.some((i) => /resume/i.test(i)));
  store.saveConfig({ tailoring: 'full' });
});

test("a job post that leaves the company's name out gives no company, not nonsense", async () => {
  const { readPosting } = await import('../src/tailor/documents.js');
  const { chromium } = await import('playwright-core');
  const b = await chromium.launch(process.env.OPENSUBMIT_CHROME ? { executablePath: process.env.OPENSUBMIT_CHROME } : { channel: 'chrome' });
  try {
    const p = await b.newPage();
    for (const [org, want] of [[{ name: '' }, ''], [{ name: 'Globex' }, 'Globex'], ['Globex', 'Globex'], [[{ name: 'Globex' }], 'Globex'], [null, '']]) {
      await p.setContent(`<script type="application/ld+json">${JSON.stringify({ '@type': 'JobPosting', hiringOrganization: org })}</script><p>Hi</p>`);
      assert.equal((await readPosting(p)).company, want);
    }
  } finally { await b.close(); }
});
