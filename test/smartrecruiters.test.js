import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { start } from './fake-smartrecruiters.js';

process.env.OPENSUBMIT_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'opensubmit-sr-'));
process.env.OPENSUBMIT_HEADLESS = '1';
const { Harness } = await import('../src/harness.js');
const store = await import('../src/store.js');
const resume = path.join(process.env.OPENSUBMIT_HOME, 'asha-resume.pdf');
let site; let h;
const questions = async () => (await h.questions()).questions;
const values = async () => Object.fromEntries((await questions()).map((q) => [q.id, q.value]));
const submits = () => h.page.evaluate(() => window.__submits);
const CONSENT = 'I have read the Privacy Policy and agree to it';
const VISA = 'Will you now or in the future require visa sponsorship?';

before(async () => {
  site = await start(); h = new Harness();
  fs.writeFileSync(resume, '%PDF-1.4 test');
  store.saveProfile({ first_name: 'Asha', last_name: 'Rao', email: 'asha@example.com', phone: '412-555-0100', city: 'Pittsburgh', state: 'Pennsylvania', website: 'https://example.com', resume,
    work: [{ title: 'Engineer', company: 'Acme', from: '06/2026', to: '08/2026', description: 'Built things' }, { title: 'Intern', company: 'Globex', from: '01/2025', to: '05/2025' }],
    education: [{ school: 'Monash University', degree: 'Bachelors', field: 'Software Engineering', from: '02/2019', to: '11/2023' }] });
});
after(async () => { await h.close(); site.stop(); fs.rmSync(process.env.OPENSUBMIT_HOME, { recursive: true, force: true }); });

test('an expired job stops right away', async () => { assert.equal((await h.open(`${site.url}/gone`)).state, 'closed'); });

test('a page that wants an emailed code goes to the person', async () => {
  const v = await h.open(`${site.url}/code/1`);
  assert.equal(v.state, 'login'); assert.deepEqual(v.questions, []);
});

test('SmartRecruiters: a whole application', async (t) => {
  const v = await h.open(`${site.url}/open/1`);
  await t.test('every question is found inside its component, and the invisible box is not', () => {
    assert.equal(v.state, 'form'); assert.equal(v.job, 'Test Engineer');
    assert.deepEqual(v.questions.map((q) => [q.id, q.type, !!q.required]), [['First name', 'text', true], ['Last name', 'text', true], ['Email', 'text', true], ['Confirm your email', 'text', true], ['Phone number', 'text', false], ['City', 'list', true], ['Resume', 'file', true], [CONSENT, 'checkbox', true]]);
    assert.ok(v.questions.at(-1).ask_user);
  });
  await t.test('jobs and schools get their own rows, and what the resume wrote over is put right', async () => {
    const r = await h.autofill();
    assert.deepEqual(r.problems.map((p) => p.id), ['City']); // the site says "Pittsburgh, PA, United States", which is not exactly "Pittsburgh"
    const q = await values();
    assert.equal(q['First name'], 'Asha'); assert.equal(q['Phone number'], '412-555-0100'); assert.equal(q.Resume, 'asha-resume.pdf'); assert.equal(q.City, undefined);
    assert.equal(q['Experience 1 / Company'], 'Acme'); assert.equal(q['Experience 2 / Title'], 'Intern'); assert.equal(q['Experience 2 / From'], '01/2025'); assert.equal(q['Experience 1 / Description'], 'Built things');
    assert.equal(q['Education 1 / Institution'], 'Monash University'); assert.equal(q['Education 1 / Major'], 'Software Engineering'); assert.equal(q['Education 2 / Institution'], undefined);
  });
  await t.test('the city needs an exact choice, and agreeing needs the person', async () => {
    const near = await h.fill({ City: 'Pittsburg' });
    assert.ok(near.problems[0].options.includes('Pittsburg, KS, United States')); assert.equal((await values()).City, undefined);
    const r = await h.fill({ City: 'Pittsburgh, PA, United States', 'Confirm your email': 'asha@example.com', [CONSENT]: 'yes' });
    assert.deepEqual(r.problems, []); assert.deepEqual(r.ask_user, [CONSENT]); assert.deepEqual(r.still_needed, [CONSENT]);
    assert.deepEqual((await h.fill({ [CONSENT]: 'yes' }, { confirmed: [CONSENT] })).still_needed, []);
    assert.equal(await h.page.evaluate(() => window.__trap), ''); assert.equal(await submits(), 0);
  });
  await t.test('screening questions: radios, lists, and the ones only the person may answer', async () => {
    const p = await h.next();
    assert.equal(p.state, 'form');
    assert.deepEqual(p.questions.map((q) => [q.id, q.type, !!q.required, !!q.ask_user]), [[VISA, 'choice', true, true], ['Have you used our product?', 'choice', true, false], ['Which shift do you prefer?', 'dropdown', true, false], ['Why us?', 'long_text', true, false], ['Desired salary', 'text', false, true], ['Gender', 'dropdown', false, true]]);
    assert.match((await h.fill({ 'Which shift do you prefer?': 'Evenings' })).problems[0].why, /not one of the options/); assert.equal((await values())['Which shift do you prefer?'], undefined);
    const r = await h.fill({ [VISA]: 'No', 'Have you used our product?': 'No', 'Which shift do you prefer?': 'Evening', 'Why us?': 'I like forms.\nReally.', 'Desired salary': '1', Gender: 'Woman' });
    assert.deepEqual(r.problems, []); assert.deepEqual(r.ask_user, [VISA, 'Desired salary', 'Gender']); assert.deepEqual(r.still_needed, [VISA]);
    const r2 = await h.fill({ [VISA]: 'No', Gender: 'Decline to say' }, { confirmed: [VISA, 'Gender'] });
    assert.deepEqual(r2.problems, []); assert.deepEqual(r2.still_needed, []);
    const q = await values(); assert.equal(q['Which shift do you prefer?'], 'Evening'); assert.equal(q[VISA], 'No');
  });
  await t.test('the picture hides the personal answer, and Submit is left to the person', async () => {
    const end = await h.next();
    assert.equal(end.state, 'last_page'); assert.equal(h.log.rec.status, 'ready'); assert.ok(fs.existsSync(path.join(h.log.dir, 'before-submit.png')));
    const covered = await h.page.locator('[data-opensubmit-private]').evaluateAll((l) => l.map((e) => { const b = e.getBoundingClientRect(); return { top: b.top, bottom: b.bottom }; }));
    const at = async (label) => { const b = await h.page.locator('spl-select', { hasText: label }).locator('button').boundingBox(); return b.y + b.height / 2; };
    const hidden = (y) => covered.some((c) => c.top <= y && c.bottom >= y);
    assert.ok(hidden(await at('Gender'))); assert.ok(!hidden(await at('shift')));
    assert.equal((await h.submit()).state, 'not_submitted'); await assert.rejects(h.press('^submit$')); assert.equal(await submits(), 0);
  });
});
