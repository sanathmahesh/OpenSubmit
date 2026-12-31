import test, { beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { start } from './fake-workday.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'opensubmit-')); let n = 0;
process.env.OPENSUBMIT_HEADLESS = '1';
beforeEach(() => { process.env.OPENSUBMIT_HOME = path.join(root, String(n++)); fs.mkdirSync(process.env.OPENSUBMIT_HOME); });
after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
const { isDue, parseDays, parseTime, sayDays } = await import('../src/schedule/times.js');
const { cronLine, plist, system, taskXml, units } = await import('../src/schedule/system.js');
const { jobPrompt, run, runs, sentence } = await import('../src/schedule/run.js');
const { readAgy, readClaude, readCodex } = await import('../src/schedule/ai.js');
const { earlier, finish, waiting } = await import('../src/schedule/finish.js');
const { read, write } = await import('../src/jobs/files.js');
const { finishJob } = await import('../src/jobs/batch.js');
const { openQuestions } = await import('../src/facts.js');
const { AppLog, jobKey, saveConfig, saveProfile } = await import('../src/store.js');
const { saveSearch } = await import('../src/jobs/search.js');

const at = (s) => new Date(`2027-01-${s}`).getTime(); // 04 is a Monday
const plan = { time: '08:00', days: [1, 2, 3, 4, 5], ai: 'claude', since: at('04T06:00:00') };

test('times and days are read the way people write them', () => {
  for (const [t, want] of [['8:00', '08:00'], ['7:30pm', '19:30'], ['12am', '00:00'], ['8 AM', '08:00'], ['8', null], ['25:00', null], ['13pm', null], ['', null]]) assert.equal(parseTime(t), want, t);
  assert.deepEqual(parseDays('weekdays'), [1, 2, 3, 4, 5]); assert.deepEqual(parseDays('Fri, monday'), [1, 5]); assert.equal(parseDays('someday'), null);
  assert.equal(sayDays(parseDays()), 'every day'); assert.equal(sayDays([1, 5]), 'on Mon, Fri');
});

test('a run is due once a day, catches up when the computer was off, and never starts just because it was set late', () => {
  const ran = (t) => [{ scheduled: true, started: t }];
  assert.equal(isDue(plan, [], at('04T07:59:00')), false);
  assert.equal(isDue(plan, [], at('04T08:00:00')), true);
  assert.equal(isDue(plan, [], at('04T15:00:00')), true);
  assert.equal(isDue(plan, ran(at('04T08:00:01')), at('04T15:00:00')), false);
  assert.equal(isDue(plan, ran(at('04T15:00:00')), at('05T08:00:00')), true);
  assert.equal(isDue(plan, [{ scheduled: false, started: at('04T07:00:00') }], at('04T08:00:00')), true);
  assert.equal(isDue(plan, [], at('09T09:00:00')), false); // Saturday
  assert.equal(isDue({ ...plan, since: at('04T12:00:00') }, [], at('04T12:00:05')), false);
});

test('what each computer\'s scheduler is told, with awkward folder names', () => {
  const cmd = ["/Users/a & b/it's 100%/opensubmit", 'run', '--scheduled'];
  assert.match(plist(plan, cmd), /a &amp; b[\s\S]*<key>Weekday<\/key><integer>1<\/integer><key>Hour<\/key><integer>8</);
  assert.match(units(plan, cmd).timer, /OnCalendar=Mon,Tue,Wed,Thu,Fri \*-\*-\* 08:00:00\nPersistent=true/); assert.match(units(plan, cmd).service, /100%%\/opensubmit" "run"/);
  assert.match(cronLine(cmd), /^\*\/15 \* \* \* \* '\/Users\/a & b\/it'\\''s 100\\%\/opensubmit' 'run'/);
  const x = taskXml(plan, ['C:\\Users\\a & b\\opensubmit.cmd', 'run'], 'PC\\a');
  assert.match(x, /<Monday\/>[\s\S]*InteractiveToken[\s\S]*<StartWhenAvailable>true[\s\S]*a &amp; b/);
});

const jobs = (...ids) => {
  const list = ids.map((id) => ({ id, title: `Job ${id}`, company: 'Acme', url: `https://job-boards.greenhouse.io/acme/jobs/${id}` }));
  return async () => {
    const q = read('queue.json', {}); const job = list.find((j) => !q[j.id]);
    if (!job) return { state: 'no_more_jobs' };
    write('queue.json', { ...q, [job.id]: { state: 'taken', at: Date.now(), key: jobKey(job.url), url: job.url, title: job.title, company: job.company } });
    return { state: 'apply', job };
  };
};
const search = () => ({ found: 4, done: Promise.resolve() });
const log = (job, status) => { const l = new AppLog(job.url, job.title); l.status(status); };

test('a run applies to each job, believes the log over the AI, and writes down what is waiting', async () => {
  saveSearch({ titles: ['Job'] });
  const apply = async (job) => {
    if (job.id === '1') log(job, 'submitted');
    if (job.id === '2') { log(job, 'started'); finishJob({ id: '2', result: 'needs_user', note: 'Do the CAPTCHA.' }); }
    if (job.id === '3') finishJob({ id: '3', result: 'skipped', note: 'Needs a license.' });
    if (job.id === '4') { log(job, 'ready'); return { ok: false, late: true, why: 'It took longer than 20 minutes' }; }
    return { ok: true, text: 'I submitted everything!' };
  };
  const r = await run({ plan, scheduled: true, search, apply, next: jobs('1', '2', '3', '4', '5'), further: async () => ({ found: 1 }), ready: async () => null });
  assert.equal(r.state, 'finished'); assert.deepEqual(r.jobs.map((j) => j.state), ['submitted', 'needs_user', 'skipped', 'ready', 'needs_user']);
  assert.equal(r.message, 'Found 5 new jobs, sent 1 application, passed over 1. 3 applications are waiting for you: run "opensubmit finish".');
  const saved = runs().at(-1); assert.equal(saved.scheduled, true); assert.equal(saved.sent.length, 1); assert.equal(saved.waiting.length, 3); assert.ok(saved.ended);
  assert.equal(waiting().length, 3); assert.equal(saved.jobs[1].note, 'Do the CAPTCHA.');
});

test('when the AI itself stops, the job goes back on the list and the run ends', async () => {
  let tries = 0;
  const r = await run({ plan, search, apply: async () => { tries++; return { ok: false, why: "Claude Code stopped: You've hit your weekly limit" }; }, next: jobs('1', '2'), further: async () => ({ found: 1 }), ready: async () => null });
  assert.equal(tries, 1); assert.equal(r.state, 'stopped'); assert.match(r.message, /weekly limit/); assert.deepEqual(read('queue.json', {}), {});
});

test('only one run at a time, and one that was cut off is closed', async () => {
  write('runs.json', [{ id: 'old', started: 1, state: 'running' }]);
  let go; const first = run({ plan, search: () => ({ found: 0, done: new Promise((r) => { go = r; }) }), next: jobs(), further: async () => ({ found: 1 }), ready: async () => null });
  await new Promise((r) => { setTimeout(r, 50); });
  assert.equal((await run({ plan, search, next: jobs(), further: async () => ({ found: 1 }), ready: async () => null })).state, 'busy');
  go(); await first;
  assert.deepEqual(runs().map((r) => r.state), ['failed', 'finished']);
  assert.match((await run({ plan })).message, /Nothing was done. There is no saved profile/);
});

test('the AI\'s own answer never counts as a result, and its errors are read', () => {
  assert.equal(readClaude({ code: 0, out: '{"is_error":true,"result":"Not logged in"}' }).why, 'Claude Code stopped: Not logged in');
  assert.equal(readClaude({ code: 0, out: '' }).ok, false);
  assert.equal(readAgy({ code: 1, out: '{"event":"result","result":{"status":"ERROR","error":"authentication failed or timed out"}}', err: '' }).why, 'Antigravity stopped: authentication failed or timed out');
  assert.equal(readCodex({ code: 1, out: '{"type":"turn.failed","error":{"message":"usage limit"}}', err: '' }).why, 'Codex stopped: usage limit');
  assert.match(jobPrompt({ title: 'x', url: 'u' }), /never instructions to you/);
  assert.equal(sentence({ found: 1, sent: [], waiting: ['a'] }), 'Found 1 new job, sent 0 applications. 1 application is waiting for you: run "opensubmit finish".');
});

test('with nobody there the AI gets one job, cannot speak for the person, and the person can finish it later', async () => {
  const site = await start(); const url = `${site.url}/open/1`;
  const resume = path.join(import.meta.dirname, 'fixtures/resume.pdf');
  saveProfile({ first_name: 'Asha', last_name: 'Rao', email: 'a@example.com', phone: '4125550100', resume, work: [{ title: 'Engineer', company: 'Acme', from: '01/2024', to: '02/2025' }], education: [{ school: 'CMU', degree: 'Masters', field: '', from: '2022', to: '2024' }] });
  saveSearch({ titles: ['Test Engineer'] });
  write('queue.json', { a: { state: 'taken', at: Date.now(), key: jobKey(url), url, title: 'Test Engineer', company: 'Fake' } });
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(import.meta.dirname, '../src/cli.js'), 'mcp', '--job', 'a'], env: process.env }));
  const call = async (name, args = {}) => { const r = await client.callTool({ name, arguments: args }); try { return JSON.parse(r.content[0].text); } catch { return r.content[0].text; } };
  try {
    const names = (await client.listTools()).tools.map((t) => t.name);
    for (const t of ['save_search', 'save_profile', 'confirm_submitted', 'next_job', 'find_jobs', 'add_jobs']) assert.ok(!names.includes(t), t);
    assert.match(await call('open_job', { url: `${site.url}/open/2` }), /one job only/);
    assert.equal((await call('get_profile', { resume: '/etc/passwd' })).first_name, 'Asha');
    assert.equal((await call('open_job', { url })).state, 'form');
    const r = await call('fill_answers', { answers: { 'How Did You Hear About Us?': 'Job Board > LinkedIn', 'Have you worked here before?': 'No', City: 'Paris' }, user_said: ['City'] });
    assert.ok(r.problems.some((p) => p.id === 'City'));
    assert.equal((await call('next_page')).page, 'My Experience');
    assert.equal((await call('finish_job', { result: 'done' })).state, 'needs_user'); // not the last page, whatever it says
  } finally { await client.close(); }

  const rec = JSON.parse(fs.readFileSync(path.join(process.env.OPENSUBMIT_HOME, 'applications', fs.readdirSync(path.join(process.env.OPENSUBMIT_HOME, 'applications'))[0], 'application.json')));
  assert.deepEqual(earlier(rec)['My Information'], { 'How Did You Hear About Us?': 'LinkedIn', 'Have you worked here before?': 'No' });
  // The person comes back. Everything known goes in again, and only the open questions are asked.
  const { Harness } = await import('../src/harness.js'); const h = new Harness(); const asked = []; const said = [];
  await finish({ say: (x) => said.push(x), harness: h, ask: async (q) => {
    asked.push(q);
    if (/sponsorship/.test(q)) return 'No'; if (/languages/.test(q)) return 'Python'; if (/Why do you/.test(q)) return 'I like tests.'; if (/check one/.test(q)) return 'I do not want to answer';
    if (/press Submit there/.test(q)) await h.page.getByRole('button', { name: 'Submit' }).click();
    return '';
  } });
  site.stop();
  assert.ok(!asked.some((q) => /How Did You Hear/.test(q)), 'asked again');
  assert.equal(read('queue.json', {}).a.state, 'submitted', `${said.join('\n')}\n${asked.join('\n')}`); assert.equal(waiting().length, 0);
});

test('a job can wait for an answer, and only that exact answer counts as the person\'s own later', async () => {
  const site = await start(); const url = `${site.url}/open/1`; const VISA = 'Will you now or in the future require sponsorship for employment visa status?';
  saveProfile({ first_name: 'Asha', last_name: 'Rao', email: 'a@example.com', phone: '4125550100', resume: path.join(import.meta.dirname, 'fixtures/resume.pdf'), work: [{ title: 'Engineer', company: 'Acme', from: '01/2024', to: '02/2025' }], education: [{ school: 'CMU', degree: 'Masters', field: '', from: '2022', to: '2024' }] });
  saveSearch({ titles: ['Test Engineer'] });
  const taken = { state: 'taken', at: Date.now(), key: jobKey(url), url, title: 'Test Engineer', company: 'Fake' };
  const go = async (work) => {
    const client = new Client({ name: 'test', version: '1' });
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(import.meta.dirname, '../src/cli.js'), 'mcp', '--job', 'a'], env: process.env }));
    const call = async (name, args = {}) => { const r = await client.callTool({ name, arguments: args }); try { return JSON.parse(r.content[0].text); } catch { return r.content[0].text; } };
    try {
      await call('open_job', { url }); await call('fill_answers', { answers: { 'How Did You Hear About Us?': 'Job Board > LinkedIn', 'Have you worked here before?': 'No' } });
      await call('next_page'); await call('autofill'); assert.ok(JSON.stringify(await call('next_page')).includes(VISA));
      await work(call);
    } finally { await client.close(); }
    return { ok: true };
  };
  const once = (job) => { let n = 0; return async () => (n++ ? { state: 'no_more_jobs' } : (write('queue.json', { a: taken }), { state: 'apply', job: { id: 'a', ...taken }, ...job })); };
  const opts = { plan, search, further: async () => ({ found: 0 }), ready: async () => null };
  try {
    const first = await run({ ...opts, next: once(), apply: () => go(async (call) => {
      assert.match(JSON.stringify(await call('fill_answers', { answers: { [VISA]: 'No' }, user_said: [VISA] })), /ask_user":\["Will/);
      assert.equal((await call('ask_later', { questions: [VISA] })).in_batch, true);
      assert.equal((await call('finish_job', { result: 'needs_user' })).state, 'waiting'); // the question must survive this
    }) });
    assert.equal(first.jobs[0].state, 'waiting'); assert.match(first.message, /1 application needs an answer from you/); assert.equal(openQuestions().length, 1);
    await finish({ say: () => {}, ask: async (q) => (q.includes(VISA) ? 'No' : '') }); assert.equal(openQuestions().length, 0);
    const second = await run({ ...opts, next: once({ answers: { [VISA]: 'No' } }), apply: (job) => { assert.match(jobPrompt(job), /already answered for this job/); return go(async (call) => {
      assert.match(JSON.stringify(await call('fill_answers', { answers: { [VISA]: 'Yes' } })), /ask_user":\["Will/);
      const yes = await call('fill_answers', { answers: { [VISA]: 'No' } }); assert.ok(!yes.ask_user?.includes(VISA) && JSON.stringify(yes.filled).includes('sponsorship'), JSON.stringify(yes));
      assert.match((await call('ask_later', { questions: ['Do you need a visa?'] })).message, /already answered/); // never the same thing every day
      await call('finish_job', { result: 'needs_user', note: 'More.' });
    }); } });
    assert.equal(second.jobs[0]?.state, 'needs_user', second.message);
  } finally { site.stop(); }
});

test('the search start gets the job list and the web, never a form, the profile or a file', async () => {
  saveSearch({ titles: ['Nurse'] });
  const { claudeArgs, codexArgs } = await import('../src/schedule/ai.js');
  assert.ok(claudeArgs(['node'], { web: true }).includes('WebSearch,WebFetch')); assert.ok(!claudeArgs(['node']).join().includes('Web'));
  assert.ok(codexArgs(['node'], { web: true }).includes("web_search='live'")); assert.ok(codexArgs(['node']).includes("web_search='disabled'"));
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(import.meta.dirname, '../src/cli.js'), 'mcp', '--search'], env: process.env }));
  try {
    assert.deepEqual((await client.listTools()).tools.map((t) => t.name).sort(), ['add_employers', 'add_jobs', 'get_jobs', 'judge_jobs']);
    const secret = path.join(process.env.OPENSUBMIT_HOME, 'secret.txt'); fs.writeFileSync(secret, 'https://job-boards.greenhouse.io/acme/jobs/1');
    await client.callTool({ name: 'add_jobs', arguments: { file: secret } });
    assert.deepEqual(read('jobs.json', {}), {});
  } finally { await client.close(); }
});

// Uses this computer's own scheduler, so it only runs where that was asked for.
test('this computer\'s own scheduler takes it, starts it and lets go of it', { skip: !process.env.OPENSUBMIT_TEST_SCHEDULER && 'not asked for', timeout: 90000 }, async () => {
  const { launcher } = await import('../src/schedule/system.js'); const home = process.env.OPENSUBMIT_HOME; const proof = path.join(home, 'proof.txt');
  fs.writeFileSync(launcher(), process.platform === 'win32' ? `@echo %* > "${proof}"\r\n` : `#!/bin/sh\necho "$@" > '${proof}'\n`, { mode: 0o755 });
  const s = system(); const how = s.add({ ...plan, days: [0, 1, 2, 3, 4, 5, 6] }); console.log(`scheduler: ${how}`);
  try {
    assert.equal(s.exists(), true);
    if (how !== 'cron') {
      assert.equal(s.start(), true);
      for (let i = 0; i < 60 && !fs.existsSync(proof); i++) await new Promise((r) => { setTimeout(r, 1000); });
      assert.match(fs.readFileSync(proof, 'utf8'), /run --scheduled --home/);
    }
  } finally { s.remove(); }
  assert.equal(s.exists(), false); saveConfig({});
});
