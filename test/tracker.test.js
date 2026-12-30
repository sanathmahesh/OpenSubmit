import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';

process.env.OPENSUBMIT_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'opensubmit-tracker-'));
const store = await import('../src/store.js');
const { list, details, fileOf, setStatus, addApplication, questions, runs } = await import('../src/tracker/data.js');
const { updateApplication } = await import('../src/tracker/tools.js');
const { startTracker } = await import('../src/tracker/server.js');
const { change, write } = await import('../src/jobs/files.js');
const { launchOptions } = await import('../src/safety.js');
after(() => fs.rmSync(process.env.OPENSUBMIT_HOME, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

const J = (n) => `https://job-boards.greenhouse.io/acme/jobs/${n}`;
const DAY = 864e5;
const log = (n, title, status) => { const l = new store.AppLog(J(n), title); if (status) l.status(status); return l; };
const find = (n) => list().find((a) => a.url === J(n));

test('a status survives the harness writing its own log, and can be undone', () => {
  const l = log(1, 'Engineer', 'submitted');
  assert.equal(find(1).status, 'applied'); assert.equal(find(1).company, 'acme');
  assert.ok(setStatus(J(1), { status: 'interview', note: 'Call with Sam' }).saved);
  l.event('something later');
  assert.equal(find(1).status, 'interview'); assert.equal(find(1).note, 'Call with Sam');
  setStatus(find(1).id, { status: 'undo' }); assert.equal(find(1).status, 'applied'); assert.equal(find(1).note, 'Call with Sam');
  assert.equal(setStatus(J(1), { status: 'promoted' }).saved, false); assert.equal(setStatus(J(999), { status: 'offer' }).saved, false);
});

test('career-ops status names and everyday words both work', () => {
  log(20, 'Words', 'submitted');
  for (const [say, id] of [['Interviewing', 'interview'], ['ghosted', 'timeout'], ['withdrawn', 'discarded'], ['online assessment', 'assessment'], ['entretien', 'interview'], ['hired', 'hired']]) { assert.ok(setStatus(J(20), { status: say }).saved, say); assert.equal(find(20).status, id); }
  assert.equal(setStatus(J(20), { status: 'evaluated' }).saved, false);
});

test('applied and silent for 60 days shows as no reply, but an interview does not', () => {
  log(2, 'Quiet', 'submitted'); log(3, 'Talking', 'submitted'); setStatus(J(3), { status: 'interview' });
  const later = list(Date.now() + 61 * DAY);
  assert.equal(later.find((a) => a.url === J(2)).status, 'timeout'); assert.equal(later.find((a) => a.url === J(3)).status, 'interview');
});

test('what the person says they sent is never sent again', () => {
  log(4, 'Sent by hand', 'ready'); assert.match(find(4).waiting, /press Submit/); assert.equal(store.alreadySubmitted(J(4)), undefined);
  setStatus(J(4), { status: 'applied' }); assert.ok(store.alreadySubmitted(J(4))); assert.equal(find(4).waiting, undefined);
  log(5, 'Unclear', 'unclear'); setStatus(J(5), { status: 'withdrawn' }); assert.ok(store.maybeSubmitted(J(5))); // no status makes an unclear one safe to send
  assert.ok(addApplication({ url: J(6), title: 'Elsewhere', company: 'Acme', on: '2026-01-05' }).saved);
  assert.ok(store.alreadySubmitted(J(6))); assert.equal(addApplication({ url: J(6), title: 'Again' }).saved, false);
  assert.equal(addApplication({ url: 'javascript:alert(1)', title: 'x' }).saved, false);
  assert.equal(details(find(6).id).title, 'Elsewhere');
  setStatus(J(6), { status: 'undo' }); assert.equal(find(6), undefined);
});

test('an AI needs the person to say what happened to one that was not sent', async () => {
  log(7, 'Not sent', 'ready');
  assert.equal((await updateApplication({ application: J(7), status: 'applied' })).saved, false);
  assert.ok((await updateApplication({ application: J(7), status: 'applied', user_said: true })).saved); assert.equal(find(7).set_by, 'your AI');
  assert.equal((await updateApplication({ application: J(8), title: 'Made up' })).saved, false);
});

test('jobs, questions and runs from other parts show up', () => {
  change('queue.json', {}, (q) => { q.a = { state: 'needs_user', key: store.jobKey(J(9)), url: J(9), title: 'Nurse', company: 'Clinic', score: 88, at: Date.now(), note: 'Needs a license number.' }; });
  assert.match(find(9).waiting, /license number/); assert.equal(find(9).score, 88);
  assert.deepEqual([questions(), runs()], [[], []]);
  write('questions.json', { x: { question: 'License number?', jobs: [{ title: 'Nurse', company: 'Clinic' }] }, y: { question: 'Old', answered_at: 1 } }); write('runs.json', [{ started: 1, state: 'finished', found: 3, sent: ['k'], message: 'ok' }]);
  assert.deepEqual(questions().map((q) => q.id), ['x']); assert.equal(runs()[0].sent, 1);
});

test('only files of the application can be read', () => {
  const l = log(10, 'Files', 'ready'); fs.writeFileSync(path.join(l.dir, 'before-submit.png'), 'x');
  l.rec.documents = { resume: { file: path.join(l.dir, 'Asha_Resume.pdf') } }; l.save(); fs.writeFileSync(path.join(l.dir, 'Asha_Resume.pdf'), 'pdf');
  store.saveProfile({ first_name: 'Asha' }); const { id } = find(10);
  assert.ok(fileOf(id, 'before-submit.png')); assert.ok(fileOf(id, 'Asha_Resume.pdf'));
  for (const n of ['application.json', '../../profile.json', '/etc/passwd', '', null]) assert.equal(fileOf(id, n), null);
  assert.equal(fileOf('../..', 'profile.json'), null);
});

const ask = (host, p, { method = 'GET', headers = {}, body } = {}) => new Promise((ok, fail) => {
  const [h, port] = host.split(':'); const r = http.request({ host: h, port, path: p, method, headers }, (res) => { let s = ''; res.on('data', (c) => { s += c; }); res.on('end', () => ok({ code: res.statusCode, text: s, headers: res.headers })); });
  r.on('error', fail); r.end(body);
});
const startKey = async (t) => JSON.parse((await ask(t.host, '/api/start', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ link: t.link().split('#')[1] }) })).text).key;

test('nothing is given out without the key, under another name, or to another website', async () => {
  const t = await startTracker();
  try {
    assert.equal(t.server.address().address, '127.0.0.1');
    for (const a of Object.values(os.networkInterfaces()).flat().filter((x) => x.family === 'IPv4' && !x.internal)) {
      await assert.rejects(new Promise((ok, fail) => { net.connect({ host: a.address, port: t.server.address().port, timeout: 2000 }, ok).on('error', fail).on('timeout', () => fail(new Error('no answer'))); }));
    }
    const key = { 'x-opensubmit-key': await startKey(t) };
    assert.equal((await ask(t.host, '/api/list', { headers: key })).code, 200);
    for (const headers of [{}, { 'x-opensubmit-key': 'guess' }, { cookie: `x-opensubmit-key=${key['x-opensubmit-key']}` }]) assert.equal((await ask(t.host, '/api/list', { headers })).code, 401);
    for (const more of [{ host: `evil.example:${t.host.split(':')[1]}` }, { host: `localhost:${t.host.split(':')[1]}` }, { origin: 'https://evil.example' }, { origin: 'null' }, { 'sec-fetch-site': 'cross-site' }, { 'sec-fetch-site': 'same-site' }]) assert.equal((await ask(t.host, '/api/list', { headers: { ...key, ...more } })).code, 403, JSON.stringify(more));
    assert.equal((await ask(t.host, '/api/status', { method: 'POST', headers: { ...key, 'content-type': 'text/plain' }, body: '{}' })).code, 415);
    const link = t.link().split('#')[1]; const use = () => ask(t.host, '/api/start', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ link }) });
    assert.equal((await use()).code, 200); assert.equal((await use()).code, 401);
    const page = await ask(t.host, '/'); assert.match(page.headers['content-security-policy'], /default-src 'none'.*frame-ancestors 'none'/); assert.equal(page.headers['cache-control'], 'no-store'); assert.equal(page.headers['access-control-allow-origin'], undefined);
    assert.doesNotMatch(page.text, /Engineer/);
  } finally { t.stop(); }
});

test('the page works in Chrome, shows job text as text, and another website gets nothing', async () => {
  const bad = log(11, '<img src=x onerror="document.title=1">', 'submitted');
  bad.page('My "Info"', [{ id: 'Why us?', value: '<b>because</b>', type: 'text' }], {});
  const t = await startTracker(); const other = http.createServer((q, r) => { r.setHeader('content-type', 'text/html'); r.end('<p>other site</p>'); });
  await new Promise((ok) => { other.listen(0, '127.0.0.1', ok); });
  const browser = await chromium.launch({ ...(process.env.OPENSUBMIT_CHROME ? { executablePath: process.env.OPENSUBMIT_CHROME } : { channel: 'chrome' }), headless: true });
  try {
    const ctx = await browser.newContext(); const page = await ctx.newPage(); const errors = [];
    page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.goto(t.link()); const row = page.locator('#list > li', { hasText: 'onerror' }); await row.waitFor();
    assert.equal(page.url(), `http://${t.host}/`); assert.equal(await page.title(), 'Your applications'); assert.equal(await page.locator('#list img').count(), 0);
    await row.locator('.open').click(); await row.getByText('My "Info" (1)').click(); assert.ok(await row.getByText('<b>because</b>').isVisible());
    await row.locator('textarea').fill('Spoke to Sam'); await row.getByText('Save note').click(); await page.locator('#list > li', { hasText: 'has a note' }).filter({ hasText: 'onerror' }).waitFor();
    await row.locator('select').selectOption('offer'); await page.getByRole('button', { name: 'Offer 1' }).waitFor(); assert.equal(find(11).status, 'offer'); assert.equal(find(11).note, 'Spoke to Sam');
    assert.ok(await page.locator('#waiting').getByText('License number?').isVisible());
    await page.reload(); await row.waitFor(); // the key lasts for this tab
    assert.deepEqual(errors, []);
    // Another website open in the same browser, even one on this computer.
    const evil = await ctx.newPage(); await evil.goto(`http://127.0.0.1:${other.address().port}/`);
    const got = await evil.evaluate(async (host) => {
      const tryIt = async (o) => { try { const r = await fetch(`http://${host}/api/list`, o); return r.type === 'opaque' ? 'hidden' : await r.text(); } catch { return 'blocked'; } };
      const frame = document.createElement('iframe'); frame.src = `http://${host}/`; document.body.append(frame); await new Promise((ok) => { frame.onload = ok; setTimeout(ok, 2000); });
      let inside = 'blocked'; try { inside = frame.contentDocument?.body?.textContent || 'blocked'; } catch { /* good */ }
      return [await tryIt(), await tryIt({ mode: 'no-cors' }), await tryIt({ headers: { 'x-opensubmit-key': 'x' } }), inside];
    }, t.host);
    for (const g of got) assert.ok(['blocked', 'hidden'].includes(g), g);
  } finally { await browser.close(); t.stop(); other.close(); other.closeAllConnections(); }
});
