// How each application went is written down, and an AI's guess is never used again until the person says it is right.
import test, { beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { start } from './fake-workday.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'opensubmit-results-')); let n = 0;
process.env.OPENSUBMIT_HEADLESS = '1';
beforeEach(() => { process.env.OPENSUBMIT_HOME = path.join(root, String(n++)); fs.mkdirSync(process.env.OPENSUBMIT_HOME); });
const { Harness } = await import('../src/harness.js');
const { buildServer } = await import('../src/server.js');
const { confirmedAnswer, decide, forgetAnswer, rememberAnswer, reused, toCheck } = await import('../src/answers.js');
const { noteEnd, results, sentences, story, summary } = await import('../src/results.js');
const { startTracker } = await import('../src/tracker/server.js');
const store = await import('../src/store.js');
const { read } = await import('../src/jobs/files.js');
const site = await start(); const h = new Harness(); h.watchEvery = 100;
after(async () => { await h.close(); site.stop(); fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });

const SHIFT = 'Which shift do you prefer?'; const TOOL = 'Which tool do you use most?';
const until = async (ok) => { for (let i = 0; i < 100; i++) { if (await ok()) return; await new Promise((r) => { setTimeout(r, 100); }); } assert.fail('it never happened'); };
// A form page with the given boxes, on the page of the pretend Workday that comes last before the review.
const form = async (id, labels) => { await h.open(`${site.url}/open/job/${id}`); await h.page.evaluate((l) => { show(2); document.querySelector('main').replaceChildren(...l.map((x) => text(x, 1)), el('<button>Submit</button>')); document.querySelector('main button').onclick = () => { app.innerHTML = '<h2>Thank you for applying</h2>'; }; }, labels); };
const box = (label) => h.page.getByLabel(label);

test('a guess is not reused on the next job until the person confirms it, and then code fills it in', async () => {
  store.saveProfile({ first_name: 'Asha', last_name: 'Rao' });
  await form(1, [SHIFT, TOOL]);
  assert.deepEqual((await h.fill({ [SHIFT]: 'Nights' })).filled, [SHIFT]);
  assert.deepEqual((await h.fill({ [TOOL]: 'Excel' }, { confirmed: [TOOL] })).filled, [TOOL]);
  assert.deepEqual(toCheck().map((x) => [x.question, x.answer, x.job]), [[SHIFT, 'Nights', 'Test Engineer']]);
  const { autofillLearned } = await import('../src/learn.js');
  await form(2, [SHIFT, TOOL]);
  assert.doesNotMatch(JSON.stringify(await h.questions()), /Nights/);
  assert.deepEqual((await autofillLearned(h)).filled, [TOOL]); // the person gave this one
  assert.ok(decide(toCheck()[0].id, { ok: true, was: 'Nights' }).saved);
  await form(3, [SHIFT, TOOL]);
  assert.deepEqual((await autofillLearned(h)).filled.sort(), [SHIFT, TOOL].sort());
  assert.equal(await box(SHIFT).inputValue(), 'Nights'); assert.equal(h.who[SHIFT], 'you, saved earlier');
});

test('which answers are kept, and what the person decides about them', () => {
  const q = (label, more) => ({ type: 'text', label, ...more });
  // From before OpenSubmit kept track of who gave an answer.
  fs.writeFileSync(path.join(process.env.OPENSUBMIT_HOME, 'answers.json'), JSON.stringify({ 'favorite tool': 'Hammer', langs: ['A', 'B'] }));
  assert.equal(confirmedAnswer(q('Favorite tool')), undefined); assert.equal(toCheck().length, 2);
  decide(toCheck().find((x) => x.question === 'langs').id, { ok: true, answer: 'A; C' }); assert.deepEqual(confirmedAnswer(q('Langs')), ['A', 'C']);
  const old = toCheck()[0]; rememberAnswer(q('Favorite tool'), 'Saw');
  assert.equal(decide(old.id, { ok: true, was: old.answer }).saved, false); // not what they were looking at
  assert.ok(decide(old.id, { ok: false }).saved); rememberAnswer(q('Favorite tool'), 'Saw'); assert.equal(toCheck().length, 0); // it does not come back
  rememberAnswer(q('Favorite tool'), 'Drill', { confirmed: true }); assert.equal(confirmedAnswer(q('Favorite tool')), 'Drill');
  rememberAnswer(q('Favorite tool'), 'Saw'); assert.equal(confirmedAnswer(q('Favorite tool')), 'Drill'); // a later guess changes nothing
  rememberAnswer(q('Favorite tool'), 'Saw', { fixed: true }); assert.equal(confirmedAnswer(q('Favorite tool')), undefined); assert.equal(toCheck()[0].answer, 'Saw');
  for (const f of [q('Please explain'), q('If yes, which one?'), q('Location', { section: 'Work Experience 1' }), q('Do you need a visa?'), q('What is your gender?'), q('Resume', { type: 'file' }), q('Have you worked for our company?')]) { rememberAnswer(f, 'x', { confirmed: true }); assert.equal(confirmedAnswer(f), undefined, f.label); }
  assert.deepEqual(reused().map((x) => x.question), ['langs']); assert.ok(forgetAnswer('Langs')); assert.equal(reused().length, 0);
});

test('a person who corrects and submits in Chrome is noticed without telling the AI', async () => {
  store.saveProfile({ first_name: 'Asha', last_name: 'Rao' }); h.ai = 'claude-code';
  await form(4, ['First Name', SHIFT, TOOL]);
  await h.autofill(); await h.fill({ [SHIFT]: 'Nights', [TOOL]: 'Excel' });
  assert.equal((await h.next()).state, 'last_page'); assert.equal(results()[0].outcome, 'filled in');
  await box(SHIFT).fill('Days'); await until(() => results()[0].corrected.length);
  assert.deepEqual(results()[0].corrected, [{ page: 'Application Questions', question: SHIFT, by: 'your AI', was: 'Nights', now: 'Days' }]);
  assert.equal(toCheck().find((x) => x.question === SHIFT).answer, 'Days');
  await h.page.getByRole('button', { name: 'Submit' }).click(); await until(() => results()[0].outcome === 'sent');
  const [r] = results(); assert.equal(r.ai, 'Claude Code'); assert.equal(r.corrected.length, 1); assert.equal(r.tries, 1); assert.deepEqual(r.answers, { 'your profile': 1, 'your AI': 2 });
  assert.match(story(r).join(' '), /^Sent, on 127\.0\.0\.1 with Claude Code, in less than a minute\. Corrected "Which shift do you prefer\?": from "Nights" to "Days"\./);
});

test('another job sent in the same tab does not mark this one as sent', async () => {
  await form(11, [SHIFT]); await h.fill({ [SHIFT]: 'Nights' }); assert.equal((await h.next()).state, 'last_page');
  await new Promise((r) => { setTimeout(r, 500); }); // it has seen this form
  await h.page.goto(`${site.url}/open/job/12`); await h.page.evaluate(() => { app.innerHTML = '<h2>Other Job</h2><label>Name <input></label>'; document.querySelectorAll('h1').forEach((x) => { x.textContent = 'Other Job'; }); });
  await until(() => h.watching === null);
  await h.page.evaluate(() => { app.innerHTML = '<h2>Thank you for applying</h2>'; }); await new Promise((r) => { setTimeout(r, 500); });
  assert.equal(results()[0].outcome, 'filled in');
});

test('an answer changed in the chat counts as corrected, and a personal one is never written down', async () => {
  store.saveProfile({ first_name: 'Asha', last_name: 'Rao' });
  await form(5, [SHIFT, 'What is your gender?']);
  await h.fill({ [SHIFT]: 'Nights' }); await h.fill({ [SHIFT]: 'Days', 'What is your gender?': 'Zebra' }, { confirmed: [SHIFT, 'What is your gender?'] });
  await h.fill({ 'What is your gender?': 'Giraffe' }, { confirmed: ['What is your gender?'] });
  const [r] = results(); assert.deepEqual(r.corrected.map((c) => [c.was, c.now]), [['Nights', 'Days']]); assert.deepEqual(r.needed, [{ what: 'question', n: 3 }]);
  assert.equal(confirmedAnswer({ type: 'text', label: SHIFT }), 'Days');
  h.result.corrected('', { id: 'Gender', label: 'Gender' }, 'you, saved during setup', 'Zebra', 'Giraffe');
  assert.doesNotMatch(JSON.stringify(read('results.json')), /Zebra|Giraffe/);
});

test('a box the page swaps out while it is being changed is still changed', async () => {
  store.saveProfile({ first_name: 'Asha', last_name: 'Rao' });
  await form(11, [SHIFT]); await h.fill({ [SHIFT]: 'Nights' });
  // The moment the box is found, the page puts a copy without the mark in its place, once.
  await h.page.evaluate(() => { const o = new MutationObserver((all) => { const n = all.find((m) => m.target.matches('input[type=text]'))?.target; if (!n) return; o.disconnect(); const c = n.cloneNode(true); c.value = n.value; c.removeAttribute('data-opensubmit'); n.replaceWith(c); window.__swapped = true; }); o.observe(document.querySelector('main'), { subtree: true, attributes: true, attributeFilter: ['data-opensubmit'] }); });
  const r = await h.fill({ [SHIFT]: 'Days' }, { confirmed: [SHIFT] });
  assert.ok(await h.page.evaluate(() => window.__swapped)); assert.deepEqual(r.problems, []); assert.equal(await box(SHIFT).inputValue(), 'Days');
});

test('why a try stopped, and several tries at one job are one application', async () => {
  await h.open(`${site.url}/login/job/1`); assert.equal(results()[0].reason, 'sign-in'); assert.deepEqual(results()[0].needed, [{ what: 'sign-in', n: 1 }]);
  await h.questions(); assert.equal(results()[0].needed.length, 1); // still the same one
  await assert.rejects(h.open('http://127.0.0.1:9/job/2')); assert.equal(results()[0].reason, 'page did not open');
  await h.open(`${site.url}/closed/job/3`); assert.equal(results()[0].outcome, 'passed over');
  await form(6, [SHIFT, TOOL]); await h.fill({ [TOOL]: 'Excel' }); await h.next();
  assert.equal(results()[0].reason, 'a question left blank'); assert.match(results()[0].why, /Which shift/);
  await form(6, [SHIFT, TOOL]); await h.fill({ [SHIFT]: 'Days', [TOOL]: 'Excel' }); await h.next();
  assert.equal(results()[0].outcome, 'filled in'); assert.equal(results()[0].tries, 2); assert.equal(results().length, 4);
  await form(7, [SHIFT]); noteEnd(h.log.rec.key, { ai_stopped: 'It took longer than 20 minutes' }); assert.equal(results()[0].reason, 'the AI stopped');
  const s = summary(); assert.deepEqual([s.tried, s.sent, s.waiting_for_submit, s.not_finished, s.passed_over], [4, 0, 1, 3, 1]);
  assert.match(sentences(s).join(' '), /4 applications tried: 0 sent, 1 filled in and not sent, 3 not finished\. 1 more passed over/);
});

test('counting never gets in the way of an application', async () => {
  fs.mkdirSync(path.join(process.env.OPENSUBMIT_HOME, 'jobs', 'results.json'), { recursive: true });
  await form(8, [SHIFT]); assert.deepEqual((await h.fill({ [SHIFT]: 'Days' })).filled, [SHIFT]);
});

test('an AI sees the results, cannot confirm its own guesses, and cannot change a confirmed answer', async () => {
  store.saveProfile({ first_name: 'Asha', last_name: 'Rao' });
  const client = new Client({ name: 'codex-mcp-client', version: '1' }); const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([buildServer(h).connect(a), client.connect(b)]);
  const call = async (name, args = {}) => JSON.parse((await client.callTool({ name, arguments: args })).content[0].text);
  await form(9, [SHIFT, TOOL]);
  rememberAnswer({ type: 'text', label: SHIFT }, 'Days', { confirmed: true });
  await call('autofill'); const r = await call('fill_answers', { answers: { [SHIFT]: 'Nights', [TOOL]: 'Excel' } });
  assert.match(r.problems[0].why, /confirmed before/); assert.equal(await box(SHIFT).inputValue(), 'Days');
  const log = await call('get_log'); assert.match(log.your_answers_to_check, /^1 answers/); assert.match(log.latest[0].went[0], /with Codex/);
  assert.ok(!(await client.listTools()).tools.some((t) => /check|confirm_answer/.test(t.name)));
  assert.equal(h.busy, 0); await client.close();
});

test('the tracker page shows how it is going, and that is where answers are checked', async () => {
  await form(10, [SHIFT, TOOL]); await h.fill({ [SHIFT]: 'Nights', [TOOL]: 'Excel' }); await h.next(); h.watching = null;
  const t = await startTracker(); const browser = await chromium.launch({ ...(process.env.OPENSUBMIT_CHROME ? { executablePath: process.env.OPENSUBMIT_CHROME } : { channel: 'chrome' }), headless: true });
  try {
    const page = await browser.newPage(); const errors = []; page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(t.link()); await page.getByText('1 application tried').waitFor();
    const item = (q) => page.locator('#check li', { hasText: q });
    await item(SHIFT).locator('textarea').fill('Days'); await item(SHIFT).getByText('Right, use it again').click(); await item(SHIFT).waitFor({ state: 'detached' });
    await item(TOOL).getByText('Never reuse').click(); await page.locator('#check').waitFor({ state: 'hidden' });
    assert.equal(confirmedAnswer({ type: 'text', label: SHIFT }), 'Days'); assert.equal(confirmedAnswer({ type: 'text', label: TOOL }), undefined);
    assert.deepEqual(results()[0].corrected.map((c) => [c.question, c.was, c.now]), [[SHIFT, 'Nights', 'Days']]); // it was wrong on that application
    await page.locator('#list .open').click(); await page.getByText('Filled in, on 127.0.0.1').waitFor();
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT, fullPage: true });
    assert.deepEqual(errors, []);
  } finally { await browser.close(); t.stop(); }
});
