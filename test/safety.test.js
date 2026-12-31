// The checks that matter most: when it may press Submit, what it hands to the person, and what it never saves.
import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { start } from './fake-workday.js';

process.env.OPENSUBMIT_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'opensubmit-safety-'));
process.env.OPENSUBMIT_HEADLESS = '1';
const { Harness } = await import('../src/harness.js');
const { needsPerson, isPersonal, norm } = await import('../src/rules.js');
const store = await import('../src/store.js');
const { confirmedAnswer, rememberAnswer } = await import('../src/answers.js');
let site; let h; let n = 0;
const toReview = async (mode = 'open') => { await h.open(`${site.url}/${mode}/job/${++n}`); await h.page.evaluate(() => show(3)); };
const submits = () => h.page.evaluate(() => window.__submits);
const stopsWith = async (re) => { const r = await h.submit(); assert.equal(r.state, 'not_submitted'); assert.match(r.why.join(' | '), re); assert.equal(await submits(), 0); };

before(async () => { site = await start(); h = new Harness(); });
beforeEach(() => store.saveConfig({ auto_submit: true }));
after(async () => { await h.close(); site.stop(); fs.rmSync(process.env.OPENSUBMIT_HOME, { recursive: true, force: true }); });

test('submits when everything checks out, then never again', async () => {
  await toReview();
  assert.equal((await h.submit()).state, 'submitted');
  assert.equal((await h.open(`${site.url}/open/job/${n}`)).state, 'already_applied');
});
test('stops when auto-submit is off', async () => { store.saveConfig({ auto_submit: false }); await toReview(); await stopsWith(/auto-submit is off/); });
test('stops at a CAPTCHA', async () => { await toReview('captcha'); await stopsWith(/captcha/); });
test('stops when a required question on an earlier page was left blank', async () => {
  await toReview(); h.log.rec.pages['My Information'] = [{ question: 'Email', answer: '', required: true }];
  await stopsWith(/My Information: Email/);
});
test('stops when a box could not be filled', async () => { await toReview(); h.trouble.Major = 'does not match'; await stopsWith(/Major/); });
test('stops when a box changed after it was filled', async () => {
  await toReview();
  await h.page.evaluate(() => document.querySelector('main').prepend(text('First Name', 1)));
  assert.deepEqual((await h.fill({ 'First Name': 'Asha' })).problems, []);
  await h.page.locator('main input[type=text]').fill('Usha');
  await stopsWith(/changed since it was filled: First Name/);
});
test('stops when the page shows an error', async () => {
  await toReview(); await h.page.evaluate(() => document.querySelector('main').append(el('<div role=alert class=error>Error: bad date</div>')));
  await stopsWith(/bad date/);
});
test('no confirmation: never presses Submit twice, not even after a restart', { timeout: 60000 }, async () => {
  await toReview('silent');
  h.settle = () => h.scan(); // don't sit through the full wait
  assert.equal((await h.submit()).state, 'unclear');
  delete h.settle;
  const again = await h.submit();
  assert.equal(again.state, 'not_submitted'); assert.equal(await submits(), 1);
  assert.equal((await new Harness().open(`${site.url}/silent/job/${n}`)).state, 'maybe_applied');
});
test('a refused application is reported, not logged as sent', async () => {
  await toReview('refuse');
  assert.equal((await h.submit()).state, 'refused');
  assert.equal(h.log.rec.status, 'refused');
});
test('personal answers are blacked out in the picture, the rest is not', async () => {
  await h.open(`${site.url}/open/job/${++n}`);
  await h.page.evaluate(() => { ans = [['City', 'Pittsburgh'], ['Gender', 'Woman'], ['Please check one of the boxes below:', 'Yes, I have a disability'], ['Are you Hispanic or Latino?', 'No'], ['Veteran status', 'Not a veteran']]; show(3); });
  await h.shot('p.png');
  const png = fs.readFileSync(path.join(h.log.dir, 'p.png')).toString('base64');
  const dark = await h.page.evaluate(async (b64) => {
    const img = new Image(); img.src = `data:image/png;base64,${b64}`; await img.decode();
    const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; const g = c.getContext('2d'); g.drawImage(img, 0, 0);
    return [...document.querySelectorAll('.answer')].map((a) => { const r = a.getBoundingClientRect(); const d = g.getImageData(r.x + scrollX, r.y + scrollY, r.width, r.height).data; return d.every((v, i) => i % 4 === 3 || v === 0); });
  }, png);
  assert.deepEqual(dark, [false, true, true, true, true]);
});
test('if the answers cannot be blacked out, no picture is saved', async () => {
  const frames = h.page.frames; h.page.frames = () => { throw new Error('x'); };
  await h.shot('q.png'); h.page.frames = frames;
  assert.ok(!fs.existsSync(path.join(h.log.dir, 'q.png')));
});

test('sign-in pages without a password box, and code pages, go to the person', async () => {
  assert.equal((await h.open(`${site.url}/email/job/1`)).state, 'login');
  await h.page.click('#e'); assert.equal((await h.questions()).state, 'login');
  await h.page.click('#ca'); // the person finishes signing in
  assert.equal((await h.questions()).page, 'My Information');
  const v = await h.open(`${site.url}/code/job/1`);
  assert.equal(v.state, 'login'); assert.deepEqual(v.questions, []);
});
test('a job the site says was already applied to is not opened again', async () => { assert.equal((await h.open(`${site.url}/applied/job/1`)).state, 'already_applied'); });
test('boxes a person cannot see are never listed', async () => {
  await h.open(`${site.url}/open/job/${++n}`);
  await h.page.evaluate(() => document.querySelector('main').append(el('<div><div style="opacity:0"><input aria-label="Fax"></div><input aria-label="Nickname" style="position:absolute;left:-9999px"><div aria-hidden=true><input aria-label="Homepage"></div></div>')));
  assert.ok(!(await h.questions()).questions.some((q) => /fax|nickname|homepage/i.test(q.id)));
});
test('a list of skills goes in one by one, and only exact matches stay', async () => {
  await h.open(`${site.url}/open/job/${++n}`); await h.page.evaluate(() => show(1));
  const r = await h.fill({ 'Skills': ['Python', 'Java', 'Scala', 'SQL'] });
  const q = (await h.questions()).questions.find((x) => /Skills/.test(x.id));
  assert.equal(q.value, 'Python; Java; SQL'); assert.equal(r.problems[0].left_out[0].value, 'Scala');
});
test('close enough is not enough', async () => {
  await h.open(`${site.url}/open/job/${++n}`);
  await h.page.evaluate(() => document.querySelector('main').append(drop('Country', 0, ['United States Minor Outlying Islands', 'India']), text('GPA', 0)));
  const r = await h.fill({ Country: 'United States', GPA: '3.5' });
  assert.equal(r.problems[0].id, 'Country'); assert.deepEqual(r.filled, ['GPA']);
});
test('which questions only the person can answer', () => {
  for (const q of ['Are you legally eligible to work in the US?', 'Will you need an H-1B?', 'Desired pay', 'Are you willing to move?', 'I acknowledge the privacy notice', 'Have you ever been arrested?', 'Military status']) assert.ok(needsPerson(q), q);
  for (const q of ['First Name', 'Why do you want this job?', 'Which languages do you use?', 'State', 'Role Description']) assert.ok(!needsPerson(q), q);
  assert.ok(isPersonal({ label: 'Name', step: 'Self Identify' })); assert.notEqual(norm('日本'), norm('中国'));
});
test('one Workday job is one job, whatever the link looks like', () => {
  const k = store.jobKey('https://x.wd5.myworkdayjobs.com/en-US/careers/job/San-Jose/Engineer_R1');
  assert.equal(store.jobKey('https://x.wd5.myworkdayjobs.com/careers/details/Engineer_R1'), k);
  assert.equal(store.jobKey('https://x.wd5.myworkdayjobs.com/careers/job/Engineer_R1/apply/applyManually?source=a'), k);
});
test('leaving an optional box blank on purpose no longer holds up Submit', async () => {
  await h.open(`${site.url}/open/job/${++n}`); await h.page.evaluate(() => show(1));
  const id = 'Education 1 / Field of Study';
  assert.match((await h.fill({ [id]: 'Software Engineering' })).problems[0].optional, /leave it blank/);
  assert.ok(h.trouble[id]); await h.fill({ [id]: '' }); assert.equal(h.trouble[id], undefined);
});
test('the record is named after the job, not the banner on top of the site', async () => {
  await h.open(`${site.url}/open/job/${++n}`);
  await h.page.evaluate(() => document.body.prepend(el('<h1>CAREERS AT ACME</h1>')));
  assert.equal((await h.scan()).heading, 'Test Engineer');
});
test('answers about one company are not reused at another', () => {
  for (const label of ['Have you worked here before?', 'How Did You Hear About Us?', 'Why do you want this job?', 'Have you ever been employed by Acme?']) { rememberAnswer({ type: 'text', label }, 'x', { confirmed: true }); assert.equal(confirmedAnswer({ type: 'text', label }), undefined, label); }
  rememberAnswer({ type: 'choices', label: 'Which languages do you use?' }, ['Python'], { confirmed: true }); assert.deepEqual(confirmedAnswer({ type: 'choices', label: 'Which languages do you use?' }), ['Python']);
});
