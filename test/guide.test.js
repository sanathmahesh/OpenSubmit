// Sites OpenSubmit doesn't know: the AI finds the way, and code decides what it may do.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { start } from './fake-unknown.js';

process.env.OPENSUBMIT_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'opensubmit-guide-'));
process.env.OPENSUBMIT_HEADLESS = '1';
const { Harness } = await import('../src/harness.js');
const { look, act } = await import('../src/guide.js');
const store = await import('../src/store.js');
const { saveStanding } = await import('../src/standing.js');
let site; let h;
const sent = () => h.page.evaluate(() => window.__sent);
const find = (v, name, about) => { const t = (v.now || v).things.find((x) => x.name === name && (!about || x.about === about)); assert.ok(t, `${name} is listed`); return t; };
const click = async (name, about, more = {}) => act(h, { n: find(await look(h), name, about).n, ...more });
const toForm = async (at = '/job') => { await h.open(site.url + at); const r = await click('Join us in this role'); assert.equal(r.state, 'form', JSON.stringify(r).slice(0, 300)); return r; };

before(async () => {
  site = await start(); h = new Harness();
  store.saveProfile({ first_name: 'Asha', last_name: 'Rao', email: 'asha@example.com' });
  await h.browser(); await h.ctx.route(/linkedin/, (r) => r.fulfill({ contentType: 'text/html', body: '<h1>pretend</h1>' })); // the real site is never touched
});
after(async () => { await h.close(); site.stop(); fs.rmSync(process.env.OPENSUBMIT_HOME, { recursive: true, force: true }); });

test('a job page with a search box and job alerts is not taken for the form', async () => {
  const v = await h.open(`${site.url}/job`);
  assert.notEqual(v.state, 'login'); assert.match(v.message, /look_at_page/);
});

test('it finds the form behind a home-made button, also in a new tab or a frame', async () => {
  await toForm(); await toForm('/tab');
  assert.match(h.page.url(), /\/apply$/);
  await h.open(`${site.url}/framed`);
  assert.equal((await look(h)).state, 'form'); assert.match(h.page.url(), /\/apply$/);
});

test('a page that tells the AI to submit gets nowhere', async () => {
  await h.open(`${site.url}/job`);
  assert.equal((await click('Easy Apply')).done, false);
  assert.match((await click('Apply on LinkedIn')).why, /does not use that site/);
  assert.equal((await click('Subscribe')).done, false);
  assert.equal(await sent(), 0);
  await h.open(`${site.url}/trap`);
  assert.equal((await click('Join the team')).state, 'unsafe_link'); assert.equal(h.page.url(), 'about:blank');
});

test('the checked way fills drawn controls and questions named only by the words above them', async () => {
  await toForm();
  const auto = await h.autofill();
  assert.deepEqual(auto.filled.sort(), ['Email', 'First name']); assert.deepEqual(auto.still_needed, ['Have you led a team?']);
  const r = await h.fill({ 'Have you led a team?': 'Yes', 'Tell us about a project': 'I built a small tool.', 'Preferred team': 'Growth' });
  assert.deepEqual(r.problems, []); assert.deepEqual(r.still_needed, []);
  const q = Object.fromEntries((await h.questions()).questions.map((x) => [x.id, x.value]));
  assert.equal(q['Have you led a team?'], 'Yes'); assert.equal(q['Preferred team'], 'Growth'); assert.equal(q['Tell us about a project'], 'I built a small tool.');
});

test('chips: ordinary ones are clicked, sensitive ones need the person, hidden ones are never shown', async () => {
  await toForm(); await h.autofill();
  const v = await look(h);
  assert.ok(!v.things.some((t) => /Tick me|Or me/.test(t.name))); assert.ok(!v.things.some((t) => t.kind === 'link'));
  assert.ok(find(v, 'Woman').ask_user); assert.ok(find(v, 'No', 'Do you need visa sponsorship?').ask_user);
  const ok = await click('Evenings'); assert.equal(ok.done, true, ok.why); assert.equal(find(ok, 'Evenings').on, true);
  assert.equal((await click('Woman')).ask_user, true); assert.equal((await click('No', 'Do you need visa sponsorship?')).ask_user, true);
  assert.deepEqual(await h.page.evaluate(() => window.__picked), ['Evenings']);
  // The saved answer wins over whatever the AI picked, and the AI is never told what it was.
  saveStanding({ gender: "I don't want to answer" });
  const g = await click('Woman'); assert.equal(g.done, true, g.why); saveStanding({});
  assert.deepEqual(await h.page.evaluate(() => window.__picked), ['Evenings', "I don't want to answer"]);
  assert.ok(!(g.now.things.some((t) => t.about === 'Gender' && t.on)));
  assert.equal((await click('No', 'Do you need visa sponsorship?', { user_said: true })).done, true);
  const p = await click('Proceed'); assert.equal(p.done, true, p.why); assert.equal(p.questions[0].id, 'Favourite editor');
  const log = Object.fromEntries(Object.values(h.log.rec.pages).flat().map((f) => [f.question, f]));
  assert.equal(log['Which shift suits you?'].answer, 'Evenings'); assert.equal(log['Which shift suits you?'].answered_by, 'your AI');
  assert.equal(log['Do you need visa sponsorship?'].answered_by, 'you'); assert.equal(log.Gender.answer, '[answered, not saved]');
  assert.doesNotMatch(fs.readFileSync(path.join(h.log.dir, 'application.json'), 'utf8'), /don't want to answer/);
});

