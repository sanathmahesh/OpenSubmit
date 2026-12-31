import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { start } from './fake-boards.js';

process.env.OPENSUBMIT_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'opensubmit-boards-'));
process.env.OPENSUBMIT_HEADLESS = '1';
const { Harness } = await import('../src/harness.js');
const store = await import('../src/store.js');
const { pickPlace } = await import('../src/sites/index.js');
const { needsPerson } = await import('../src/rules.js');
const resume = path.join(process.env.OPENSUBMIT_HOME, 'asha-resume.pdf');
let site; let h;
const values = async () => Object.fromEntries((await h.questions()).questions.map((q) => [q.id, q.value]));
const CONSENT = 'May we record interviews? See our privacy policy.';
const submits = () => h.page.evaluate(() => window.__submits);

before(async () => {
  site = await start(); h = new Harness();
  fs.writeFileSync(resume, '%PDF-1.4 test');
  store.saveProfile({ first_name: 'Asha', last_name: 'Rao', email: 'asha@example.com', phone: '4125550100', city: 'Pittsburgh', state: 'Pennsylvania', country: 'United States of America', linkedin: 'https://linkedin.com/in/example', resume,
    work: [{ title: 'Engineer', company: 'Acme', from: '06/2026', to: '08/2026' }, { title: 'Intern', company: 'Globex', from: '01/2025', to: '05/2025' }],
    education: [{ school: 'Monash University', degree: "Bachelor's Degree", field: 'Software Engineering', from: '2019', to: '2023' }] });
});
after(async () => { await h.close(); site.stop(); fs.rmSync(process.env.OPENSUBMIT_HOME, { recursive: true, force: true }); });

test('closed jobs stop right away on all three', async () => {
  assert.equal((await h.open(`${site.url}/gone`)).state, 'closed');
  assert.equal((await h.open(`${site.url}/gone-lever`)).state, 'closed');
});

test('Greenhouse: lists, uploads that disappear, job rows', async () => {
  const v = await h.open(`${site.url}/greenhouse/jobs/1`);
  assert.equal(v.state, 'form'); // the invisible CAPTCHA badge is not a CAPTCHA to solve
  const r = await h.autofill();
  assert.deepEqual(r.problems.map((p) => p.id), ['Education 1 / Discipline']); // Software Engineering is not on the list
  let q = await values();
  assert.equal(q['Location (City)'], 'Pittsburgh, Pennsylvania, United States');
  assert.equal(q.Country, 'United States +1');
  assert.equal(q['Resume/CV'], 'asha-resume.pdf'); assert.equal(q['Cover Letter'], undefined);
  assert.equal(q['Employment 2 / Company name'], 'Globex'); assert.equal(q['Employment 1 / Start date month'], 'June'); assert.equal(q['Employment 1 / Start date year'], '2026');
  assert.equal(q['Education 1 / School'], 'Monash University'); assert.equal(q['Education 1 / Discipline'], undefined);
  const visa = 'Are you legally authorized to work in the United States?';
  const r2 = await h.fill({ 'Which offices would you consider?': ['Pittsburgh', 'Remote'], [visa]: 'Yes' });
  assert.deepEqual(r2.ask_user, [visa]); assert.deepEqual(r2.problems, []); assert.deepEqual(r2.still_needed, [visa]);
  assert.deepEqual((await h.fill({ [visa]: 'Yes' }, { confirmed: [visa] })).still_needed, []);
  q = await values(); assert.equal(q['Which offices would you consider?'], 'Pittsburgh; Remote');
  await h.page.evaluate(() => { document.getElementById('first_name-error').style.display = 'block'; });
  assert.deepEqual((await h.questions()).errors_on_page, ['First Name is required.']);
  assert.equal(await submits(), 0);
});

test('Greenhouse: an upload the site refused is never called filled', async () => {
  await h.open(`${site.url}/greenhouse/jobs/broken-upload`);
  const r = await h.fill({ 'Resume/CV': resume });
  assert.deepEqual(r.filled, []); assert.equal(r.problems[0].id, 'Resume/CV'); assert.ok(r.still_needed.includes('Resume/CV'));
});

test('Lever: waits for the resume reader, then corrects what it typed', async () => {
  const v = await h.open(`${site.url}/lever/job-1`);
  assert.equal(v.state, 'form');
  assert.deepEqual(v.questions.filter((x) => x.required).map((x) => x.id), ['Resume/CV', 'Full name', 'Email', 'Will you require visa sponsorship?', 'Have you used our product?', 'How did you hear about us?', 'Which university did you attend?', 'Why us?', CONSENT]);
  const asks = v.questions.filter((x) => x.ask_user).map((x) => x.id);
  assert.deepEqual(asks, ['Will you require visa sponsorship?', CONSENT, 'Gender']); // not the long list of schools, not how to pronounce a name
  const r = await h.autofill();
  assert.deepEqual(r.problems, []);
  const q = await values();
  assert.equal(q['Full name'], 'Asha Rao'); assert.equal(q['Current location'], 'Pittsburgh, PA, USA'); assert.equal(q['Resume/CV'], 'ASHA-RESUME.PDF');
  // A very long list is not sent to the AI, and any entry on it can still be found.
  const school = 'Which university did you attend?'; const long = v.questions.find((x) => x.id === school);
  assert.equal(long.options, undefined); assert.match(long.note, /^303 choices, too many to show/); assert.ok(JSON.stringify(long).length < 300);
  const miss = async (x) => (await h.fill({ [school]: x })).problems.find((p) => p.id === school);
  assert.equal((await miss('Penn State University')).options[0], 'Pennsylvania State University');
  const none = await miss('MIT'); assert.deepEqual(none.options, ['Other (School Not Listed)']); assert.match(none.note, /none of the 303 .*one telling word/);
  assert.equal(await h.page.locator('[name=c6]').inputValue(), '');
  const r2 = await h.fill({ 'Will you require visa sponsorship?': 'No', 'Which tools have you used?': ['Git', 'Docker'], 'Have you used our product?': 'No', 'How did you hear about us?': 'Friend', 'Why us?': 'I like forms.\nReally.', 'Which university did you attend?': 'University 7', [CONSENT]: 'No, I do not consent' }, { confirmed: ['Will you require visa sponsorship?', CONSENT] });
  assert.deepEqual(r2.problems, []); assert.deepEqual(r2.still_needed, []);
  const end = await h.next();
  assert.equal(end.state, 'last_page'); assert.equal(h.log.rec.status, 'ready');
  assert.equal((await h.submit()).state, 'not_submitted'); assert.equal(await submits(), 0);
});

test('Ashby: Yes/No buttons, required marks that are only a style, and the autofill box is left alone', async () => {
  const v = await h.open(`${site.url}/ashby/job-2`);
  assert.equal(v.state, 'form');
  assert.ok(v.questions.find((x) => x.id === 'Full Legal Name').required);
  const r = await h.autofill();
  assert.deepEqual(r.problems, []);
  const r2 = await h.fill({ 'Have you shipped a mobile app?': 'No', 'How many years have you coded?': '3-5', 'Will you now or in the future require sponsorship?': 'No' });
  assert.deepEqual(r2.problems, []); assert.deepEqual(r2.still_needed, ['Phone Number: SMS', 'Phone Number: WhatsApp', 'Will you now or in the future require sponsorship?']);
  const c = await h.fill({ 'Phone Number: SMS': 'No', 'Phone Number: WhatsApp': 'Yes' });
  assert.deepEqual(c.ask_user, ['Phone Number: SMS', 'Phone Number: WhatsApp']); // consent is the person's call
  const c2 = await h.fill({ 'Phone Number: SMS': 'No', 'Phone Number: WhatsApp': 'Yes' }, { confirmed: c.ask_user });
  assert.deepEqual(c2.problems, []);
  assert.match((await values())['Phone Number: SMS'], /^No/); assert.match((await values())['Phone Number: WhatsApp'], /^Yes/);
  const q = await values();
  assert.equal(q['Full Legal Name'], 'Asha Rao'); assert.equal(q.Resume, 'asha-resume.pdf'); assert.equal(q['Have you shipped a mobile app?'], 'No'); assert.equal(q.Location, 'Pittsburgh, Pennsylvania, United States');
  assert.equal(await h.page.evaluate(() => window.__autofill), undefined); assert.equal(await submits(), 0);
});

test('places match only when they are the same place', () => {
  const o = ['Pittsburgh, PA, USA', 'Pittsburg, KS, USA'];
  assert.equal(pickPlace('Location', 'Pittsburgh, Pennsylvania', o), o[0]);
  assert.equal(pickPlace('Location', 'Pittsburgh, Ohio', o), null);
  assert.equal(pickPlace('Location', 'Pittsburgh', o), null);
});

test('two jobs in an embedded form are two jobs, and the form page is the same job as its posting', () => {
  assert.equal(store.jobKey('https://boards.greenhouse.io/a/jobs/7?gh_jid=7'), store.jobKey('https://job-boards.greenhouse.io/a/jobs/7'));
  assert.notEqual(store.jobKey('https://x.com/careers?gh_jid=1'), store.jobKey('https://x.com/careers?gh_jid=2'));
  assert.equal(store.jobKey('https://jobs.ashbyhq.com/a/b/application'), store.jobKey('https://jobs.ashbyhq.com/a/b'));
  assert.equal(store.jobKey('https://jobs.lever.co/a/b/apply'), store.jobKey('https://jobs.lever.co/a/b?lever-source=x'));
});

test('consent and privacy boxes go to the person', () => {
  for (const l of ['I acknowledge the Privacy Policy', 'Are you legally authorized to work?', 'What is your age range?']) assert.ok(needsPerson(l), l);
});
