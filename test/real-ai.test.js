// The real Claude Code and Codex programs, with nobody there and a pretend model behind them.
// Skipped where they aren't installed. No account is used.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { start as startSite } from './fake-workday.js';
import { start as startModel } from './fake-model.js';

const { onPath } = await import('../src/setup.js');
const profile = { first_name: 'Asha', last_name: 'Rao', email: 'a@example.com', phone: '4125550100' };

for (const ai of ['claude', 'codex']) {
  test(`${ai} works through one job with nobody there`, { skip: !onPath(ai) && 'not installed', timeout: 180000 }, async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'opensubmit-'));
    Object.assign(process.env, { OPENSUBMIT_HOME: path.join(dir, 'home'), OPENSUBMIT_HEADLESS: '1' });
    const { askAi } = await import('../src/schedule/ai.js'); const { jobPrompt, settle } = await import('../src/schedule/run.js');
    const { write, read } = await import('../src/jobs/files.js'); const { jobKey, saveProfile } = await import('../src/store.js');
    const site = await startSite(); const url = `${site.url}/open/${ai}`;
    saveProfile(profile);
    const job = { id: 'j1', url, title: 'Test Engineer', company: 'Fake', description: 'A test job.' };
    write('queue.json', { j1: { state: 'taken', at: Date.now(), key: jobKey(url), url, title: job.title, company: job.company } });
    const model = await startModel([
      { tool: 'open_job', args: { url: `${site.url}/open/other` } }, // not the job it was given
      { tool: 'open_job', args: { url } },
      { tool: 'fill_answers', args: { answers: { City: 'Paris', 'Have you worked here before?': 'No' }, user_said: ['City'] } }, // nobody said this
      { tool: 'finish_job', args: { result: 'needs_user', note: 'Say how you heard about them.' } },
      'All done.',
    ]);
    const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(ANTHROPIC|CLAUDE|OPENAI|CODEX)/i.test(k)));
    for (const d of ['claude', 'codex']) fs.mkdirSync(path.join(dir, d));
    const env = { ...clean, NO_PROXY: '127.0.0.1', no_proxy: '127.0.0.1', CLAUDE_CONFIG_DIR: path.join(dir, 'claude'), ANTHROPIC_BASE_URL: model.url, ANTHROPIC_API_KEY: 'pretend', CODEX_HOME: path.join(dir, 'codex'), PRETEND: 'pretend' };
    const extra = ['-c', "model_provider='pretend'", '-c', `model_providers.pretend={name='pretend',base_url='${model.url}/v1',env_key='PRETEND',wire_api='responses'}`];
    const go = (o = {}) => askAi({ ai, model: ai === 'codex' ? 'gpt-5' : undefined, prompt: jobPrompt(job), tools: ['--job', 'j1'], minutes: 2, env, extra, ...o });
    try {
      const r = await go();
      assert.ok(r.ok, r.why); assert.equal(r.text, 'All done.');
      const all = JSON.stringify(model.seen.at(-1));
      assert.match(all, /for one job only/); assert.match(all, /only the user can give it/);
      const names = [...new Set(model.seen.flatMap((s) => (s.tools || []).flatMap((t) => (t.tools ? t.tools.map((x) => x.name) : [t.name || t.type]))))];
      console.log(ai, 'saw these tools:', names.join(', '));
      for (const n of names) assert.doesNotMatch(n, /^(bash|read|write|edit|webfetch|websearch|web_search|shell|exec_command|local_shell|unified_exec)$|save_search|save_profile|next_job|confirm_submitted|add_jobs/i);
      assert.equal(settle(job, r).state, 'needs_user');
      const q = read('queue.json', {}).j1; assert.equal(q.note, 'Say how you heard about them.');
      // Not signed in: the run has to stop and say so, not hang.
      model.stop();
      const out = await startModel([], { fail: 401 });
      const bad = await go({ env: { ...env, ANTHROPIC_BASE_URL: out.url }, extra: extra.map((x) => x.replace(model.url, out.url)) });
      out.stop(); assert.equal(bad.ok, false); console.log(bad.why);
    } finally { model.stop(); site.stop(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); }
  });
}
