import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { start } from './fake-workday.js';

process.env.OPENSUBMIT_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'opensubmit-'));
process.env.OPENSUBMIT_HEADLESS = '1';
const { Harness } = await import('../src/harness.js');
const store = await import('../src/store.js');
const resume = path.join(process.env.OPENSUBMIT_HOME, 'resume.pdf');
let site; let h;
const E = 'Education 1 / Field of Study';

before(async () => {
  site = await start(); h = new Harness();
  fs.writeFileSync(resume, '%PDF-1.4 test');
  store.saveProfile({ first_name: 'Asha', last_name: 'Rao', email: 'asha@example.com', phone: '4125550100', city: 'Pittsburgh', state: 'Pennsylvania', resume,
    work: [{ title: 'Engineer', company: 'Acme', location: 'Pittsburgh', from: '06/2026', to: '08/2026', description: '- Built things\n- Fixed things' }, { title: 'Intern', company: 'Globex', from: '01/2025', to: '05/2025', description: 'Helped' }, { title: 'Tutor', company: 'CMU', from: '09/2024', to: '12/2024' }],
    education: [{ school: 'CMU', degree: 'Masters', field: 'Management Information Systems', from: '2025', to: '2026' }, { school: 'Monash', degree: 'Bachelors', field: 'Software Engineering', from: '2019', to: '2023' }] });
});
after(async () => { await h.close(); site.stop(); fs.rmSync(process.env.OPENSUBMIT_HOME, { recursive: true, force: true }); });

test('closed jobs stop right away', async () => { assert.equal((await h.open(`${site.url}/closed/a`)).state, 'closed'); });

test('a login page is handed to the person, and the robots-only box is left alone', async () => {
  const v = await h.open(`${site.url}/login/a`);
  assert.equal(v.state, 'login');
  assert.ok(!v.questions.some((q) => /password|website/i.test(q.id)));
  await h.autofill();
  assert.equal(await h.page.evaluate(() => window.__trap), '');
  assert.equal(await h.page.locator('#pw').inputValue(), '');
});

test('a whole application, start to finish', async (t) => {
  const url = `${site.url}/open/job/42`;
  let v = await h.open(url);
  assert.equal(v.page, 'My Information');

  await t.test('page 1: profile fills the basics, grouped list works', async () => {
    const r = await h.autofill();
    assert.deepEqual(r.problems, []);
    const r2 = await h.fill({ 'How Did You Hear About Us?': 'Adobe Source > Adobe.com', 'Have you worked here before?': 'No' });
    assert.deepEqual(r2.problems, []); assert.deepEqual(r2.still_needed, []);
    const q = Object.fromEntries((await h.questions()).questions.map((x) => [x.id, x.value]));
    assert.equal(q['How Did You Hear About Us?'], 'Adobe.com'); assert.equal(q.State, 'Pennsylvania'); assert.equal(q.Email, 'asha@example.com');
    v = await h.next(); assert.equal(v.page, 'My Experience');
  });

  await t.test('page 2: three jobs, two schools, and the major is never swapped', async () => {
    const r = await h.autofill();
    assert.equal(r.problems.length, 1);
    assert.equal(r.problems[0].id, 'Education 2 / Field of Study');
    assert.match(r.problems[0].why, /not on this site/);
    const c = await h.fill({ 'Certifications / Certification': 'Azure AI' });
    assert.match(c.problems[0].why, /picked "Microsoft Certified: Azure AI Fundamentals/);
    const q = Object.fromEntries((await h.questions()).questions.map((x) => [x.id, x.value]));
    assert.equal(q[E], 'Management Information Systems');
    assert.equal(q['Education 2 / Field of Study'], undefined);
    assert.equal(q['Certifications / Certification'], undefined);
    assert.equal(q['Work Experience 3 / Company'], 'CMU'); assert.equal(q['Work Experience 1 / From'], '06/2026'); assert.equal(q['Education 2 / From'], '2019');
    assert.match(q['Resume/CV / Upload a file (5MB max)'] || '', /resume\.pdf/);
    v = await h.next(); assert.equal(v.page, 'Application Questions');
  });

  await t.test('page 3: visa and personal questions are never answered by the AI alone', async () => {
    const E2 = 'Please check one of the boxes below:';
    assert.ok(v.questions.find((q) => q.id === E2).ask_user);
    const visa = v.questions.find((q) => /sponsorship/.test(q.id)).id;
    const r = await h.fill({ [visa]: 'No', Gender: 'Man', 'Which languages do you use?': ['Python', 'Java'], 'Why do you want this job?': 'I like fixing forms.' });
    assert.deepEqual(r.ask_user.sort(), ['Gender', visa].sort());
    const r2 = await h.fill({ [visa]: 'No', Gender: 'Decline to say', [E2]: 'I do not want to answer' }, { confirmed: [visa, 'Gender', E2] });
    assert.deepEqual(r2.problems, []);
    v = await h.next(); assert.equal(v.state, 'review');
  });

  await t.test('submit stays with the person until they switch it on', async () => {
    assert.equal((await h.submit()).state, 'not_submitted');
    assert.equal(await h.page.evaluate(() => window.__submits), 0);
    await assert.rejects(h.press('^submit$'));
    store.saveConfig({ auto_submit: true });
    h.trouble['Education 2 / Field of Study'] = 'test';
    assert.equal((await h.submit()).state, 'not_submitted');
    h.trouble = {};
    assert.equal((await h.submit()).state, 'submitted');
    store.saveConfig({ auto_submit: false });
  });

  await t.test('the log has every answer and who gave it, minus the personal ones', async () => {
    const [r] = store.listApplications().filter((x) => x.status === 'submitted');
    const all = Object.values(r.pages).flat();
    assert.equal(all.find((f) => f.question === 'First Name').answered_by, 'your profile');
    assert.equal(all.find((f) => /sponsorship/.test(f.question)).answered_by, 'you');
    assert.equal(all.find((f) => /Why do you/.test(f.question)).answered_by, 'your AI');
    assert.equal(all.find((f) => f.question === 'Gender').answer, '[answered, not saved]');
    assert.equal(all.find((f) => /boxes below/.test(f.question)).answer, '[answered, not saved]');
    assert.doesNotMatch(JSON.stringify(r), /Decline to say|do not want to answer/);
    assert.ok(fs.existsSync(path.join(r.dir, 'before-submit.png')));
    assert.equal((await h.open(url)).state, 'already_applied');
    const saved = JSON.parse(fs.readFileSync(path.join(process.env.OPENSUBMIT_HOME, 'answers.json')));
    assert.ok(!Object.keys(saved).some((k) => /sponsor|gender/.test(k)));
  });
});
