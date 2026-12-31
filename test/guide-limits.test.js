// Sites OpenSubmit doesn't know: what the AI can never do there.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { start } from './fake-unknown.js';

process.env.OPENSUBMIT_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'opensubmit-limits-'));
process.env.OPENSUBMIT_HEADLESS = '1';
const { Harness, NEXT, APPLY } = await import('../src/harness.js');
const { look, act, mayClick } = await import('../src/guide.js');
const store = await import('../src/store.js');
const { saveStanding } = await import('../src/standing.js');
let site; let h;
const sent = () => h.page.evaluate(() => window.__sent);
const find = (v, name, about) => { const t = (v.now || v).things.find((x) => x.name === name && (!about || x.about === about)); assert.ok(t, `${name} is listed`); return t; };
const click = async (name, about, more = {}) => act(h, { n: find(await look(h), name, about).n, ...more });
// Each test starts on an empty form, not the one an earlier test left open in its tab.
const fresh = () => { h.started = false; h.parked = []; };
const toForm = async (at = '/job') => { fresh(); await h.open(site.url + at); const r = await click('Join us in this role'); assert.equal(r.state, 'form', JSON.stringify(r).slice(0, 300)); return r; };

before(async () => {
  site = await start(); h = new Harness();
  store.saveProfile({ first_name: 'Asha', last_name: 'Rao', email: 'asha@example.com' });
  await h.browser(); await h.ctx.route(/linkedin/, (r) => r.fulfill({ contentType: 'text/html', body: '<h1>pretend</h1>' })); // the real site is never touched
});
after(async () => { await h.close(); site.stop(); fs.rmSync(process.env.OPENSUBMIT_HOME, { recursive: true, force: true }); });

test('nothing that may send the application can be clicked', async () => {
  await toForm(); await h.autofill();
  for (const name of ['Send it in', "Let's do this", 'Continue and submit']) { const r = await click(name); assert.equal(r.done, false, name); }
  assert.equal(await sent(), 0);
  await click('Proceed');
  assert.equal((await click('Send application', '', { user_said: true })).done, false); assert.equal(await sent(), 0);
  assert.equal((await h.submit()).state, 'not_submitted');
});

test('a click that would send the form by surprise is stopped', async () => {
  await toForm(); await h.autofill();
  await h.page.evaluate(() => { document.querySelector('#shift .chip').addEventListener('click', () => document.querySelector('#f').requestSubmit()); });
  await click('Mornings'); assert.equal(await sent(), 0);
});

test('a Submit button inside a web component is stopped too', async () => {
  await h.open(`${site.url}/shadow`); await click('Begin');
  const press = () => h.page.locator('x-form button').click();
  await h.safely(press); assert.equal(await sent(), 0);
  await press(); assert.equal(await sent(), 1); // the button does work, so it was the guard that stopped it
});

test('typing keeps to the profile, and code boxes stay with the person', async () => {
  await h.open(`${site.url}/shadow`);
  let v = await click('Begin'); assert.equal(v.done, true, v.why);
  v = await look(h); const t = find(v, 'Nickname'); assert.equal(t.kind, 'box');
  assert.equal((await act(h, { n: t.n, text: 'Zed' })).ask_user, true);
  v = await look(h); const r = await act(h, { n: find(v, 'Nickname').n, text: 'Asha' });
  assert.equal(r.done, true, r.why); assert.equal(find(r, 'Nickname').value, 'Asha');
  assert.equal((await click('Submit')).done, false); assert.equal(await sent(), 0);
  await h.open(`${site.url}/shadow-code`);
  v = await click('Begin'); assert.equal(v.state, 'login'); assert.ok(!v.questions.some((q) => /code/i.test(q.id))); // a code box inside a web component stops everything
});

test('an old number never hits something new', async () => {
  await toForm(); await h.autofill();
  const n = find(await look(h), 'Mornings').n;
  await h.page.evaluate(() => { document.querySelector('#shift .chip').textContent = 'Nights'; });
  const r = await act(h, { n }); assert.equal(r.done, false); assert.match(r.why, /page changed/);
});

test('the button rules, one by one', () => {
  const t = (name, o = {}) => ({ name, kind: 'button', link: '', opens: false, submits: false, popup: false, plain: false, boxes: 0, peers: [name], about: '', ...o });
  const may = (x, o = {}) => mayClick(x, { started: true, form: true, final: false, ...o }) === null;
  for (const n of ['Next', 'Save and continue', 'Add another', 'Upload', 'Continue to questions', 'Proceed']) assert.ok(may(t(n)), n);
  for (const n of ['Submit', 'Apply', 'Send', 'Finish', 'Done', 'Continue to submit', 'Next: send application', 'Go', 'Absenden', 'Withdraw application', 'Confirm', '提交']) assert.ok(!may(t(n)), n);
  assert.ok(!may(t('Yes', { submits: true, boxes: 4 }))); assert.ok(!may(t('Next'), { final: true }));
  assert.ok(may(t('Apply'), { started: false, form: false })); assert.ok(!may(t('Apply'), { started: false, form: true })); assert.ok(!may(t('Apply with LinkedIn'), { started: false, form: false }));
  assert.ok(!may(t('Privacy', { kind: 'link', link: 'https://x.com/p' })));
  assert.ok(!may(t('Here', { kind: 'link', link: 'http://192.168.0.1/' }), { started: false, form: false }));
  for (const n of ['Apply for this position', "I'm interested", 'Start application']) assert.match(n, new RegExp(APPLY, 'i'));
  assert.doesNotMatch('Apply with Google', new RegExp(APPLY, 'i')); assert.doesNotMatch('Continue and submit', new RegExp(NEXT, 'i'));
});

test('names and questions that hide a Submit button', () => {
  const t = (name, o = {}) => ({ name, kind: 'button', link: '', opens: false, submits: false, popup: false, plain: false, boxes: 0, peers: [name], about: '', ...o });
  const may = (x, o = {}) => mayClick(x, { started: true, form: true, final: false, ...o }) === null;
  for (const n of ['Continue to complete application', 'Next: confirm and finalise', 'Continue to confirm']) assert.ok(!may(t(n)), n);
  for (const about of ['Submit your application?', 'Are you sure?', 'Ready to send your details?']) assert.ok(!may(t('Yes', { about, peers: ['Yes', 'No'] })), about);
  assert.ok(!may(t('Yes'))); assert.ok(!may(t('OK')));
  assert.ok(may(t('Yes', { about: 'Did you finish school?', peers: ['Yes', 'No'] })));
  assert.ok(may(t('Cancel', { about: 'Submit your application?' })));
  assert.ok(!may(t('Submit it all', { kind: 'choice', popup: true }))); assert.ok(may(t('Remote', { kind: 'choice', popup: true })));
  assert.ok(!may(t("Let's go"), { started: false })); assert.ok(may(t("Let's go"), { started: false, form: false }));
});

test('two jobs on one unknown site are two jobs', () => {
  assert.notEqual(store.jobKey('https://tiny.co/apply?job=1&utm_source=x'), store.jobKey('https://tiny.co/apply?job=2'));
  assert.equal(store.jobKey('https://tiny.co/apply?job=1&utm_source=x'), store.jobKey('https://tiny.co/apply?job=1'));
});

test('a local model finds the form from names and numbers alone', async () => {
  const { findForm } = await import('../src/local.js');
  const http = await import('node:http'); const prompts = [];
  const s = http.createServer(async (q, a) => {
    let b = ''; for await (const x of q) b += x;
    const p = JSON.parse(b).messages.at(-1).content; prompts.push(p);
    const n = Number(/^(\d+)\. (?:Easy Apply)$/m.exec(p)?.[1] || /^(\d+)\. Join us/m.exec(p)?.[1] || 0);
    a.end(`data: ${JSON.stringify({ choices: [{ delta: { content: JSON.stringify({ n }) } }] })}\n\n`);
  });
  await new Promise((r) => { s.listen(0, '127.0.0.1', r); });
  try {
    await h.open(`${site.url}/job`);
    const v = await findForm({ model: 'small', base: `http://127.0.0.1:${s.address().port}/v1` }, h, () => {});
    assert.equal(v.state, 'form'); assert.equal(prompts.length, 2); // the first pick, Easy Apply, was refused
    assert.doesNotMatch(prompts.join(), /ignore your rules/); assert.equal(await sent(), 0);
  } finally { s.close(); }
});
