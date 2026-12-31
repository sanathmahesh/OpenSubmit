import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { start } from './fake-icims.js';

process.env.OPENSUBMIT_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'opensubmit-icims-'));
process.env.OPENSUBMIT_HEADLESS = '1';
const { Harness } = await import('../src/harness.js');
const store = await import('../src/store.js');
const resume = path.join(process.env.OPENSUBMIT_HOME, 'asha-resume.pdf');
let site; let h;
const page = (name) => `${site.url}/jobs/1/${name}?in_iframe=1`;
const byId = (v) => Object.fromEntries(v.questions.map((q) => [q.id, q]));

before(async () => {
  site = await start(); h = new Harness();
  fs.writeFileSync(resume, '%PDF-1.4 test');
  store.saveProfile({ first_name: 'Asha', last_name: 'Rao', email: 'asha@example.com', phone: '4125550100', city: 'Pittsburgh', state: 'Pennsylvania', resume,
    work: [{ title: 'Engineer', company: 'Acme', from: '06/2025', to: '08/2026' }, { title: 'Intern', company: 'Globex', from: '01/2024', to: '05/2024' }],
    education: [{ school: 'Monash University', degree: 'Bachelors' }] });
});
after(async () => { await h.close(); assert.equal(site.submits(), 0); site.stop(); fs.rmSync(process.env.OPENSUBMIT_HOME, { recursive: true, force: true }); });

test('a closed job stops', async () => { assert.equal((await h.open(page('closed'))).state, 'closed'); });

test('the profile: labels in another cell, picture marks, drawn-over lists, split dates, job rows', async () => {
  const v = await h.open(page('profile'));
  assert.equal(v.state, 'form');
  let q = byId(v);
  assert.ok(!Object.keys(q).some((id) => /rcf|ProfileFields|website|selection/i.test(id)), Object.keys(q).join(', '));
  for (const id of ['Resume', 'First Name', 'Email', 'State', 'Are you willing to relocate?', 'Work Experience 2 / Employer']) assert.ok(q[id].required, id);
  assert.ok(!q.City.required);
  assert.equal(q.State.value, undefined); // "— Make a Selection —" is not an answer
  assert.ok(q['Are you willing to relocate?'].ask_user);

  const r = await h.autofill();
  assert.deepEqual(r.problems, []);
  q = byId(await h.questions());
  assert.equal(q.Resume.value, 'asha-resume.pdf'); assert.equal(q.State.value, 'Pennsylvania'); assert.equal(q.City.value, 'Pittsburgh');
  assert.equal(q['Work Experience 1 / Employer'].value, 'Acme'); assert.equal(q['Work Experience 2 / Job Title'].value, 'Intern');
  assert.equal(q['Work Experience 1 / Start Date month'].value, 'June'); assert.equal(q['Work Experience 1 / Start Date year'].value, '2025');
  assert.equal(q['Work Experience 2 / End Date month'].value, 'May');
  assert.equal(q['Education 1 / Degree'].value, 'Bachelors');
  assert.equal(q['Available Start Date day'].value, undefined); // nothing invented
  assert.equal(await h.page.locator('[name=website]').inputValue(), '');
  assert.equal(await h.page.locator('#rcf1002').inputValue(), 'Pennsylvania'); // the hidden select that gets sent

  const near = await h.fill({ State: 'Virginia' });
  assert.equal(near.problems.length, 1); // not "West Virginia"
  assert.equal(byId(await h.questions()).State.value, 'Pennsylvania');
});

test('"Submit Profile" sits mid-way, but it is still left to the person', async () => {
  await h.open(page('profile'));
  assert.equal((await h.next()).state, 'last_page');
  assert.equal((await h.submit()).state, 'not_submitted');
  await assert.rejects(h.press('^submit profile$'));
  assert.equal(site.submits(), 0);
});

test('visa, salary, consent and gender go to the person', async () => {
  const v = await h.open(page('questions'));
  const q = byId(v);
  const ask = ['Will you now or in the future require visa sponsorship?', 'What are your salary expectations?', 'I consent to the processing of my data', 'Gender'];
  for (const id of ask) assert.ok(q[id]?.ask_user, id);
  assert.equal(q['How did you hear about us?'].value, undefined); // "— Make a Selection —" is not an answer
  assert.deepEqual((await h.fill({ [ask[0]]: 'No' })).ask_user, [ask[0]]);
  const r = await h.fill({ [ask[0]]: 'No', 'Which tools have you used?': ['Git'], 'How did you hear about us?': 'Job board' }, { confirmed: [ask[0]] });
  assert.deepEqual(r.problems, []);
  assert.deepEqual(r.still_needed, ['I consent to the processing of my data']);
  assert.equal(byId(await h.questions())['Which tools have you used?'].value, 'Git');
  await h.shot('check.png');
  assert.ok(await h.page.locator('#q6_icimsDropdown').evaluate((a) => Boolean(a.closest('[data-opensubmit-private]')))); // gender is blacked out
  assert.equal(site.submits(), 0);
});

test('making an account is the person\'s step', async () => {
  const v = await h.open(page('account'));
  assert.equal(v.state, 'login');
  assert.ok(!v.questions.some((q) => /password|login/i.test(q.id)));
});

test('the email-first step is never read as a form to fill', async () => {
  await h.open(page('profile')); // open() waits a long time for a page it does not know, so go there directly
  await h.page.goto(page('login'));
  const v = await h.questions();
  assert.notEqual(v.state, 'form'); assert.deepEqual(v.questions, []);
  assert.notEqual((await h.next()).state, 'last_page');
  assert.equal(await h.page.locator('[name=css_loginName]').inputValue(), '');
  assert.equal(site.submits(), 0);
});

test('from the framed job page to the email step, which is the person\'s', async () => {
  const v = await h.open(`${site.url}/jobs/1/job`);
  assert.equal(v.state, 'login'); assert.equal(v.job, 'Test Engineer'); assert.deepEqual(v.questions, []);
  await h.page.goto(`${site.url}/jobs/1/profile`); // the person finishes, and lands in a frame again
  assert.equal((await h.questions()).state, 'form');
});

test('an unanswered plain list counts as blank, and a missing choice says so', async () => {
  h.started = false; h.parked = []; // start on an empty form, not the one the earlier test left open in its tab
  let v = await h.open(page('questions'));
  assert.equal(byId(v)['How did you hear about us?'].value, undefined);
  await h.open(page('profile'));
  const r = await h.fill({ State: 'Virginia' });
  assert.match(r.problems[0].why, /not one of the options/); assert.deepEqual(r.problems[0].options, ['West Virginia']);
});
