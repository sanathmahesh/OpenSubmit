// The joins between the pieces, found by taking one made-up person from setup to Submit in a single go.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { pickPlace } from '../src/sites/index.js';
import { start as workday } from './fake-workday.js';
import { start as boards } from './fake-boards.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'opensubmit-'));
Object.assign(process.env, { OPENSUBMIT_HOME: dir, OPENSUBMIT_HEADLESS: '1' });
const { Harness } = await import('../src/harness.js');
const { buildServer } = await import('../src/server.js');
const { listApplications, saveProfile } = await import('../src/store.js');
const { askStanding } = await import('../src/setup.js');
const { loadStanding } = await import('../src/standing.js');

test('a state or a degree written another way is found, a different one never is', () => {
  const degree = (w, ...o) => pickPlace('Degree', w, o); const state = (w, ...o) => pickPlace('State', w, o);
  assert.equal(degree('Bachelor of Science', 'High School', 'Bachelors', 'Masters'), 'Bachelors');
  assert.equal(degree('Bachelor of Science', "Bachelor's Degree", "Master's Degree"), "Bachelor's Degree");
  assert.equal(degree('B.S.', 'Bachelor of Arts', 'Bachelor of Science'), 'Bachelor of Science');
  assert.equal(degree('MBA', 'Master of Business Administration (M.B.A.)', "Master's Degree"), 'Master of Business Administration (M.B.A.)');
  for (const no of ['Bachelor of Arts', "Bachelor's or higher", 'Some college', 'Bachelors in progress', 'Masters', 'Associate of Science']) assert.equal(degree('Bachelor of Science', no), null, no);
  assert.equal(degree('Masters', 'Master of Science'), null);
  assert.equal(state('PA', 'Ohio', 'Pennsylvania', 'Texas'), 'Pennsylvania');
  assert.equal(state('Pennsylvania', 'Ohio (OH)', 'Pennsylvania (PA)'), 'Pennsylvania (PA)');
  assert.equal(state('Pennsylvania', ...'AL AK AZ CA CO CT FL GA OH PA TX'.split(' ')), 'PA');
  assert.equal(state('WA', 'New South Wales', 'Western Australia'), null); assert.equal(state('Washington', 'NSW', 'WA'), null);
});

test('setup never takes visa and salary answers it could not use', async () => {
  const run = async (country) => {
    fs.rmSync(path.join(dir, 'standing.json'), { force: true });
    const asked = []; let last = ''; const tries = [country, ''];
    await askStanding((t) => { last = t; asked.push(t); }, async () => { const q = asked.findLast((t) => /\?/.test(t)) || last; return /Which country/.test(q) ? tries.shift() ?? '' : /yearly salary/.test(q) ? '85000' : ''; });
    return { salary: asked.some((t) => /yearly salary/.test(t)), saved: loadStanding() };
  };
  const skipped = await run(''); assert.equal(skipped.salary, false); assert.equal(skipped.saved.salary, undefined);
  const unclear = await run('anywhere'); assert.equal(unclear.salary, false); assert.equal(unclear.saved.country, undefined);
  const us = await run('us'); assert.equal(us.saved.country, 'US'); assert.equal(us.saved.salary, '85000');
});

test('filled forms stay open side by side until the person sends them', async () => {
  saveProfile({ first_name: 'Maya', last_name: 'Lind', email: 'maya@example.com', phone: '4125550143', city: 'Pittsburgh', state: 'PA', country: 'United States', linkedin: 'linkedin.com/in/maya', resume: path.resolve(import.meta.dirname, 'fixtures/resume.pdf'),
    work: [], education: [{ school: 'Pitt', degree: 'Bachelor of Science', field: 'Information Science', from: '2017', to: '2021' }] });
  const a = await workday(); const b = await boards(); const h = new Harness(); h.watchEvery = 200;
  const client = new Client({ name: 'test', version: '1' }); const [x, y] = InMemoryTransport.createLinkedPair();
  await buildServer(h).connect(x); await client.connect(y);
  const call = async (name, args = {}) => JSON.parse((await client.callTool({ name, arguments: args })).content[0].text);
  try {
    const first = `${a.url}/open/job/1`; const second = `${b.url}/greenhouse/acme/jobs/1`;
    await call('add_jobs', { text: `${first}\n${second}`, from_user: true });
    const one = await call('next_job'); assert.equal(one.job.url, first);
    await call('open_job', { url: first });
    assert.ok((await call('autofill')).filled.includes('State'));
    await call('fill_answers', { answers: { 'How Did You Hear About Us?': 'Job Board > LinkedIn', 'Have you worked here before?': 'No' } });
    await call('next_page');
    const auto = await call('autofill'); assert.ok(auto.filled.includes('Education 1 / Degree'));
    const field = 'Education 1 / Field of Study';
    const no = await call('fill_answers', { answers: { [field]: 'Marketing' } }); assert.match(no.problems.find((p) => p.id === field).why, /not one of the choices/);
    assert.ok(!(await call('fill_answers', { answers: { [field]: '' } })).problems.some((p) => p.id === field)); assert.ok(!(field in h.trouble));
    const filled = h.page;
    await call('finish_job', { id: one.job.id, result: 'ready' });

    const two = await call('next_job'); assert.equal(two.job.url, second);
    const opened = await call('open_job', { url: second });
    assert.deepEqual(opened.waiting_in_chrome, ['Test Engineer']); assert.notEqual(h.page, filled); assert.equal(filled.isClosed(), false);
    assert.deepEqual((await call('finish_job')).jobs.map((j) => j.title), ['Test Engineer', 'Test Engineer']);
    await call('autofill');
    assert.equal(await h.page.locator('#question_1').inputValue(), 'https://www.linkedin.com/in/maya'); // Workday refuses it without https

    // Going back finds the form as it was left.
    const again = await call('open_job', { url: first });
    assert.ok(again.still_filled); assert.equal(h.page, filled);
    assert.equal(h.waiting().length, 1);

    // The person presses Submit in the other tab, and that one is recorded, not the one in front.
    const [other] = h.waiting(); await other.page.evaluate(() => { document.body.innerHTML = '<h1>Thank you for applying</h1>'; });
    for (let i = 0; i < 40 && h.waiting().length; i++) await new Promise((r) => { setTimeout(r, 200); });
    const status = Object.fromEntries(listApplications().map((r) => [r.url, r.status]));
    assert.equal(status[second], 'submitted'); assert.notEqual(status[first], 'submitted');

    assert.deepEqual((await call('confirm_submitted')).also_submitted, ['Test Engineer']);

    // One that was ready for Submit is watched again once it is back in front.
    h.log.status('ready'); await call('open_job', { url: `${b.url}/lever/job-2` }); await call('open_job', { url: first }); assert.equal(h.page, filled); assert.ok(h.watching);

    // A job that was given up doesn't keep a tab.
    await call('finish_job', { id: one.job.id, result: 'skipped' });
    assert.equal((await call('open_job', { url: `${b.url}/lever/job-1` })).waiting_in_chrome, undefined);
  } finally { await client.close(); await h.close(); a.stop(); b.stop(); }
});
test.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
