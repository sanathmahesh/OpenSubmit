import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { start } from './fake-workday.js';

test('an AI can drive it the way Claude Code or Codex would', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'opensubmit-'));
  const site = await start();
  const client = new Client({ name: 'test', version: '1' });
  const cli = path.join(import.meta.dirname, '../src/cli.js');
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [cli, 'mcp'], env: { ...process.env, OPENSUBMIT_HOME: dir, OPENSUBMIT_HEADLESS: '1' } }));
  const call = async (name, args = {}) => { const r = await client.callTool({ name, arguments: args }); return JSON.parse(r.content[0].text); };
  try {
    const names = (await client.listTools()).tools.map((t) => t.name);
    for (const n of ['open_job', 'get_questions', 'autofill', 'fill_answers', 'next_page', 'look_at_page', 'page_action', 'submit', 'confirm_submitted', 'get_profile', 'save_profile', 'get_log', 'save_search', 'find_jobs', 'get_jobs', 'linkedin_alerts', 'add_jobs', 'next_job', 'ask_later', 'save_answers', 'finish_job']) assert.ok(names.includes(n), n);
    assert.ok((await call('get_profile')).empty);
    const shown = await call('save_profile', { profile: { first_name: 'Asha', last_name: 'Rao', email: 'a@example.com', phone: '4125550100' } });
    assert.equal(shown.saved, false); assert.match(shown.show_user, /Asha Rao/); assert.ok((await call('get_profile')).empty);
    assert.ok((await call('save_profile', { user_checked: true })).saved);
    const v = await call('open_job', { url: `${site.url}/open/9` });
    assert.equal(v.state, 'form');
    const auto = await call('autofill');
    assert.ok(auto.filled.includes('Email'));
    const r = await call('fill_answers', { answers: { 'How Did You Hear About Us?': 'Job Board > LinkedIn', 'Have you worked here before?': 'No' } });
    assert.deepEqual(r.still_needed, []);
    assert.equal((await call('next_page')).page, 'My Experience');
    // A small model skipped autofill and made up a person. The profile wins, and facts it lacks go to the user.
    await call('open_job', { url: `${site.url}/open/10` });
    const made = await call('fill_answers', { answers: { 'First Name': 'John', Email: 'john.doe@example.com', City: 'San Francisco', 'Have you worked here before?': 'No' } });
    assert.ok(made.filled_from_profile.includes('Email')); assert.deepEqual(made.filled, ['Have you worked here before?']);
    const why = Object.fromEntries(made.problems.map((q) => [q.id, q.why]));
    assert.match(why['First Name'], /Kept what the saved profile says/); assert.match(why.City, /only the user can give it/);
    const now = Object.fromEntries((await call('get_questions')).questions.map((q) => [q.id, q.value]));
    assert.equal(now['First Name'], 'Asha'); assert.equal(now.Email, 'a@example.com'); assert.equal(now.City, undefined);
    assert.deepEqual((await call('fill_answers', { answers: { City: 'Pittsburgh' }, user_said: ['City'] })).filled, ['City']);
    assert.equal((await call('submit')).state, 'not_submitted');
    assert.equal((await call('get_log')).applications.length, 2);
  } finally { await client.close(); site.stop(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
});
