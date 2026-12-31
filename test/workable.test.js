// fake-workable.js was corrected against two real Workable jobs on 2026-12-30, filled with made-up details and never sent.
// Seen there: answers drawn as "question + answer", dates that ignore pasted text, new entries that open above the old ones,
//   an upload button that changes its words, the phone country behind a flag, and read-only lists.
// Still guessed: the cookie banner, several-choice questions, a visible Turnstile check and the closed-job wording.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { start } from './fake-workable.js';

process.env.OPENSUBMIT_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'opensubmit-workable-'));
process.env.OPENSUBMIT_HEADLESS = '1';
const { Harness } = await import('../src/harness.js');
const store = await import('../src/store.js');
const resume = path.join(process.env.OPENSUBMIT_HOME, 'asha-resume.pdf');
const JOB = 'Experience 2 (not saved yet)';
const VISA = 'Do you need visa sponsorship?'; const PAY = 'What are your salary expectations?'; const YEARS = 'How many years have you tested software?';
const CONSENT = 'I have read the privacy notice and consent to it';
let site; let h;
const values = async () => Object.fromEntries((await h.questions()).questions.map((q) => [q.id, q.value]));
const win = (k) => h.page.evaluate((x) => window[x], k);

before(async () => {
  site = await start(); h = new Harness();
  fs.writeFileSync(resume, '%PDF-1.4 test');
  store.saveProfile({ first_name: 'Asha', last_name: 'Rao', email: 'asha@example.com', phone: '4125550100', country: 'United States', resume,
    work: [{ title: 'Engineer', company: 'Acme', from: '06/2026', to: '08/2026' }, { company: 'Globex', from: '01/2025', to: '05/2025' }],
    education: [{ school: 'Monash University', degree: 'Bachelors', field: 'Software Engineering', from: '02/2019', to: '11/2023' }, { school: 'Example College', degree: 'Masters', field: 'Testing', from: '01/2024', to: '12/2025' }] });
});
after(async () => { await h.close(); site.stop(); fs.rmSync(process.env.OPENSUBMIT_HOME, { recursive: true, force: true }); });

test('a closed job stops right away', async () => { assert.equal((await h.open(`${site.url}/closed/j/1`)).state, 'closed'); });

test('a Turnstile check on the form is left for the person, and Submit waits for it', async () => {
  const v = await h.open(`${site.url}/captcha/j/1`);
  assert.equal(v.state, 'form'); assert.match(v.captcha, /The user does the CAPTCHA/);
  store.saveConfig({ auto_submit: true });
  const r = await h.submit(); assert.equal(r.state, 'not_submitted'); assert.match(r.why.join(' | '), /captcha/);
  store.saveConfig({ auto_submit: false });
  assert.equal(await win('__submits'), 0);
});

test('a Workable application, up to the Submit button', async (t) => {
  const v = await h.open(`${site.url}/open/j/2`);
  const q = Object.fromEntries(v.questions.map((x) => [x.id, x]));

  await t.test('questions are read by their own words', () => {
    assert.equal(v.state, 'form');
    assert.deepEqual(Object.keys(q), ['First name', 'Last name', 'Email', 'Country code', 'Phone', 'Headline', 'Resume', 'Cover letter', 'Why do you want this job?', 'Have you used a test framework before?', VISA, YEARS, 'Which tools do you know?', PAY, 'Gender', CONSENT]);
    assert.deepEqual(q[VISA].options, ['Yes', 'No']); assert.deepEqual(q['Which tools do you know?'].options, ['Git', 'Docker', 'Jenkins']);
    assert.deepEqual(Object.values(q).filter((x) => !x.required).map((x) => x.id), ['Country code', 'Headline', 'Cover letter', 'Which tools do you know?', 'Gender']);
    assert.deepEqual(Object.values(q).filter((x) => x.ask_user).map((x) => x.id), [VISA, PAY, 'Gender', CONSENT]);
  });

  await t.test('cookies are declined', async () => { assert.equal(await win('__cookies'), 'no'); });

  await t.test('the profile goes in, each school and job is saved as its own entry, and one with a gap is left open', async () => {
    const r = await h.autofill();
    assert.deepEqual(r.problems, []);
    const now = await values();
    assert.equal(now['First name'], 'Asha'); assert.equal(now.Phone, '4125550100'); assert.equal(now['Country code'], 'United States (+1)');
    assert.equal(now.Resume, 'asha-resume.pdf'); assert.equal(now['Cover letter'], undefined); assert.equal(await win('__imported'), 0);
    assert.match(now['Education 2 / Saved entry'], /^Monash University, /); assert.match(now['Education 1 / Saved entry'], /^Example College, /); // newest on top
    assert.deepEqual((await win('__saved')).map((x) => x[1]).sort(), ['Engineer', 'Example College', 'Monash University']);
    assert.match(now['Education 2 / Saved entry'], /02\/2019/); assert.match(now['Experience 1 / Saved entry'], /08\/2026/);
    assert.equal(now[`${JOB} / Company`], 'Globex'); // no title in the profile, and the site wants one, so this is for the person
    assert.deepEqual(r.still_needed.filter((x) => x.startsWith(JOB)), [`${JOB} / Title`]);
    assert.equal(await win('__submits'), 0);
    await h.page.locator('[data-ui="experience"] button', { hasText: 'Cancel' }).click();
  });

  await t.test('a near match is refused, an exact one is picked', async () => {
    const r = await h.fill({ [YEARS]: '1-3' });
    assert.match(r.problems[0].why, /not one of the options/); assert.equal((await values())[YEARS], undefined);
    const ok = await h.fill({ [YEARS]: '1-3 years', 'Have you used a test framework before?': 'Yes', 'Which tools do you know?': ['Git', 'Jenkins'], 'Why do you want this job?': 'I like tests.' });
    assert.deepEqual(ok.problems, []);
    const now = await values(); assert.equal(now[YEARS], '1-3 years'); assert.equal(now['Which tools do you know?'], 'Git; Jenkins');
  });

  await t.test('visa, salary, gender and consent wait for the person', async () => {
    const mine = { [VISA]: 'No', [PAY]: '50000', Gender: 'Woman', [CONSENT]: 'yes' };
    const r = await h.fill(mine);
    assert.deepEqual(r.ask_user, Object.keys(mine)); assert.deepEqual(r.still_needed, [VISA, PAY, CONSENT]);
    const r2 = await h.fill(mine, { confirmed: Object.keys(mine) });
    assert.deepEqual(r2.problems, []); assert.deepEqual(r2.still_needed, []);
    assert.equal((await values()).Gender, '[answered]');
  });

  await t.test('the last page is a real form and Submit is never pressed', async () => {
    assert.equal((await h.next()).state, 'last_page');
    assert.ok(await h.page.locator('input[role="combobox"]').last().evaluate((e) => Boolean(e.closest('[data-opensubmit-private]')))); // gender is blacked out in the picture
    assert.equal((await h.submit()).state, 'not_submitted');
    assert.equal(await win('__submits'), 0);
    assert.equal(await h.page.locator('[name="website_url"]').inputValue(), '');
    await h.page.evaluate(() => document.querySelector('form').requestSubmit()); // the counter does work
    assert.equal(await h.page.evaluate(() => document.querySelector('[name=gdpr]').checked && window.__submits), 1);
  });
});
