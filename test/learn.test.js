// What the AI worked out once is done by code the next time, and what it keeps holds no words and no answers.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { start } from './fake-unknown.js';

process.env.OPENSUBMIT_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'opensubmit-learn-'));
process.env.OPENSUBMIT_HEADLESS = '1';
const { Harness } = await import('../src/harness.js');
const { look, act } = await import('../src/guide.js');
const { openJob, withLearned, fillLearned, autofillLearned, nextLearned } = await import('../src/learn.js');
const store = await import('../src/store.js');
const { saveStanding } = await import('../src/standing.js');
let site; let h;
const file = () => fs.readFileSync(path.join(process.env.OPENSUBMIT_HOME, 'jobs', 'learned.json'), 'utf8');
const click = async (name, more = {}) => { const v = await look(h); const t = v.things.find((x) => x.name === name); assert.ok(t, `${name} is listed`); const r = await act(h, { n: t.n, ...more }); assert.equal(r.done, true, `${name}: ${r.why}`); return r; };

before(async () => { site = await start(); h = new Harness(); store.saveProfile({ first_name: 'Asha', last_name: 'Rao', email: 'asha@example.com' }); });
after(async () => { await h.close(); site.stop(); fs.rmSync(process.env.OPENSUBMIT_HOME, { recursive: true, force: true }); });

test('first time: the AI finds the way and works the odd controls', async () => {
  assert.equal((await openJob(h, `${site.url}/nurse-job`)).state, 'unknown');
  await click('Join us as Night Nurse');
  await click('Nights');
  await click('Choose'); await click('ER');
  const r = await fillLearned(h, { 'Preferred clinic': 'North Annex' });
  assert.equal(r.problems[0].id, 'Preferred clinic'); // plain typing is not enough on this one
  await click('Preferred clinic', { text: 'North Annex' }); await click('North Annex');
  assert.deepEqual(Object.values(h.byHand).map((b) => [b.id, b.value, b.sure]), [['Which shift suits you?', 'Nights', true], ['Which unit do you want?', 'ER', true]]);
  assert.deepEqual(h.trouble, {});
  await click('Proceed');
});

test('next time: straight to the form, and the odd controls are ordinary questions', async () => {
  const v = await withLearned(h, await openJob(h, `${site.url}/nurse-job2`)); // another job title on the same button
  assert.equal(v.state, 'form'); assert.match(h.page.url(), /nurse\?2$/);
  const q = Object.fromEntries(v.questions.map((x) => [x.id, x]));
  assert.deepEqual(q['Which shift suits you?'].options, ['Days', 'Nights']); assert.equal(q['Which unit do you want?'].type, 'dropdown');
  const r = await fillLearned(h, { 'Which shift suits you?': 'Days', 'Which unit do you want?': 'ICU', 'Preferred clinic': 'North Clinic' });
  assert.deepEqual(r.problems, []); assert.deepEqual(r.filled.sort(), ['Preferred clinic', 'Which shift suits you?', 'Which unit do you want?']);
  assert.equal(await h.page.evaluate(() => `${document.querySelector('#w').value}|${document.querySelector('#unit').innerText}|${document.querySelector('[aria-pressed=true]').innerText}`), 'North Clinic|ICU|Days');
  const bad = await fillLearned(h, { 'Which unit do you want?': 'Surgery' });
  assert.deepEqual(bad.problems[0].options, ['ICU', 'ER']);
  assert.equal((await nextLearned(h)).questions[0].label ?? (await h.questions()).questions[0].id, 'Page two Favourite editor'.replace('Page two ', ''));
});

test('what it keeps has no words from the page and no answers', () => {
  const kept = file();
  assert.doesNotMatch(kept, /nurse|shift|unit|clinic|ICU|North|Join|Proceed|Nights/i);
  for (const s of Object.values(JSON.parse(kept))) for (const k of Object.keys(s)) assert.ok(['route', 'misses', 'how', 'next', 'at'].includes(k), k);
});

test('a learned personal question still only takes the saved answer', async () => {
  await openJob(h, `${site.url}/job`); await click('Join us in this role');
  await click('Woman', { user_said: true });
  const v = await withLearned(h, await openJob(h, `${site.url}/job`));
  const g = v.questions.find((x) => x.id === 'Gender'); assert.equal(g.ask_user, true); assert.equal(g.value, undefined);
  assert.deepEqual((await fillLearned(h, { Gender: 'Man' })).ask_user, ['Gender']);
  saveStanding({ gender: "I don't want to answer" });
  assert.ok((await autofillLearned(h)).filled.includes('Gender')); saveStanding({});
  assert.deepEqual(await h.page.evaluate(() => window.__picked), ["I don't want to answer"]);
});

test('a way that stopped working is given back to the AI, then forgotten', async () => {
  const p = path.join(process.env.OPENSUBMIT_HOME, 'jobs', 'learned.json'); const all = JSON.parse(file());
  const [host] = Object.keys(all); all[host].route = [{ kind: 'button', name: 'f'.repeat(20) }]; fs.writeFileSync(p, JSON.stringify(all));
  assert.equal((await openJob(h, `${site.url}/job`)).state, 'unknown'); assert.equal(JSON.parse(file())[host].misses, 1);
  assert.equal((await openJob(h, `${site.url}/job`)).state, 'unknown'); assert.equal(JSON.parse(file())[host].route, undefined);
});

test('a planted way can not press what is not allowed', async () => {
  const { createHash } = await import('node:crypto'); const print = (s) => createHash('sha256').update(s.toLowerCase()).digest('hex').slice(0, 20);
  const p = path.join(process.env.OPENSUBMIT_HOME, 'jobs', 'learned.json'); const all = JSON.parse(file()); const [host] = Object.keys(all);
  all[host].route = [{ kind: 'button', name: print('Easy Apply') }]; all[host].next = print('Send it in'); fs.writeFileSync(p, JSON.stringify(all));
  await openJob(h, `${site.url}/job`); assert.equal(await h.page.evaluate(() => window.__sent), 0);
  await click('Join us in this role'); await autofillLearned(h); await nextLearned(h);
  assert.equal(await h.page.evaluate(() => window.__sent), 0);
});
