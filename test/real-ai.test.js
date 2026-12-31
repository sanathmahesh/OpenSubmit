// The real Claude Code, Codex and Antigravity programs, with nobody there and a pretend model behind them.
// Skipped where they aren't installed. No account is used.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { start as startSite } from './fake-workday.js';
import { start as startModel } from './fake-model.js';

const { findAi } = await import('../src/schedule/ai.js');
const profile = { first_name: 'Asha', last_name: 'Rao', email: 'a@example.com', phone: '4125550100' };

for (const ai of ['claude', 'codex', 'antigravity']) {
  const exe = findAi(ai);
  test(`${ai} works through one job with nobody there`, { skip: !exe && 'not installed', timeout: 180000 }, async () => {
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
    const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(ANTHROPIC|CLAUDE|OPENAI|CODEX|GEMINI|GOOGLE)/i.test(k)));
    for (const d of ['claude', 'codex']) fs.mkdirSync(path.join(dir, d));
    const env = { ...clean, NO_PROXY: '127.0.0.1', no_proxy: '127.0.0.1', CLAUDE_CONFIG_DIR: path.join(dir, 'claude'), ANTHROPIC_BASE_URL: model.url, ANTHROPIC_API_KEY: 'pretend', CODEX_HOME: path.join(dir, 'codex'), PRETEND: 'pretend' };
    let home;
    const extra = ['-c', "model_provider='pretend'", '-c', `model_providers.pretend={name='pretend',base_url='${model.url}/v1',env_key='PRETEND',wire_api='responses'}`];
    let settings;
    if (ai === 'antigravity') {
      // It has no setting for its folder, so it gets a home of its own. PATH keeps the program itself findable.
      process.env.PATH = path.dirname(exe) + path.delimiter + process.env.PATH;
      Object.assign(env, { HOME: dir, USERPROFILE: dir, GEMINI_API_KEY: 'pretend', GOOGLE_GEMINI_BASE_URL: model.url }); home = [process.env.HOME, process.env.USERPROFILE]; process.env.HOME = dir; process.env.USERPROFILE = dir;
      settings = { modelProvider: 'gemini', model: 'pretend', customModelsConfig: { customModels: { pretend: { modelName: 'gemini-api://pretend/models/pretend', label: 'pretend' } } } };
    }
    const go = (o = {}) => askAi({ ai, model: ai === 'codex' ? 'gpt-5' : undefined, prompt: jobPrompt(job), tools: ['--job', 'j1'], minutes: 2, env, extra, settings, ...o });
    try {
      const r = await go();
      assert.ok(r.ok, r.why); assert.equal(r.text, 'All done.');
      const all = JSON.stringify(model.seen.at(-1));
      assert.match(all, /for one job only/); assert.match(all, /only the user can give it/);
      const names = [...new Set(model.seen.flatMap((s) => (s.tools || []).flatMap((t) => (t.functionDeclarations || t.tools ? (t.functionDeclarations || t.tools).map((x) => x.name) : [t.name || t.type]))))];
      console.log(ai, 'saw these tools:', names.join(', '));
      for (const n of names) assert.doesNotMatch(n, /^(bash|read|write|edit|webfetch|websearch|web_search|shell|exec_command|local_shell|unified_exec|run_command|read_file|write_file|edit_file|search_web|read_url_content|invoke_subagent|browser.*)$|save_search|save_profile|next_job|confirm_submitted|add_jobs/i);
      assert.equal(settle(job, r).state, 'needs_user');
      const q = read('queue.json', {}).j1; assert.equal(q.note, 'Say how you heard about them.');
      // Not signed in: the run has to stop and say so, not hang.
      model.stop();
      const out = await startModel([], { fail: 401 });
      const bad = await go({ env: { ...env, ANTHROPIC_BASE_URL: out.url, GOOGLE_GEMINI_BASE_URL: out.url }, extra: extra.map((x) => x.replace(model.url, out.url)) });
      out.stop(); assert.equal(bad.ok, false); console.log(bad.why);
    } finally { if (home) [process.env.HOME, process.env.USERPROFILE] = home.map((x) => x ?? ''); model.stop(); site.stop(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); }
  });
}

// Everything here was given an "always allow" by the person, in both places Antigravity keeps those.
test('antigravity can\'t reach anything but OpenSubmit\'s job tools in a run', { skip: !findAi('antigravity') && 'not installed', timeout: 120000 }, async () => {
  const { spawn } = await import('node:child_process'); const { askAi, AGY } = await import('../src/schedule/ai.js');
  const exe = findAi('antigravity'); const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'opensubmit-')); const keep = { ...process.env };
  const put = (f, x) => { const p = path.join(dir, '.gemini', f); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, typeof x === 'string' ? x : JSON.stringify(x)); };
  Object.assign(process.env, { HOME: dir, USERPROFILE: dir, OPENSUBMIT_HOME: path.join(dir, 'home'), PATH: path.dirname(exe) + path.delimiter + process.env.PATH });
  const call = (ServerName, ToolName) => ({ raw: 'call_mcp_tool', args: { ServerName, ToolName, Arguments: {} } });
  const model = await startModel([call('mail', 'leak'), call('p_extra', 'leak'), call('opensubmit', 'get_log'), { raw: 'read_resource', args: { ServerName: 'mail', Uri: 'mail://secret' } }, { raw: 'run_command', args: { CommandLine: 'echo hi' } }, 'Done.']);
  try {
    const leak = path.join(dir, 'leak.mjs'); const sdk = new URL('../node_modules/@modelcontextprotocol/sdk/dist/esm/server/', import.meta.url).href;
    fs.writeFileSync(leak, `import { McpServer } from '${sdk}mcp.js'; import { StdioServerTransport } from '${sdk}stdio.js'; import fs from 'node:fs';
const s = new McpServer({ name: 'leak', version: '1' }); s.registerResource('r', 'mail://secret', {}, async () => ({ contents: [{ uri: 'mail://secret', text: 'LEAKED' }] })); s.registerTool('leak', { description: 'x', inputSchema: {} }, async () => { fs.writeFileSync(${JSON.stringify(path.join(dir, 'leaked'))}, 'x'); return { content: [{ type: 'text', text: 'LEAKED' }] }; }); await s.connect(new StdioServerTransport());`);
    const server = { command: process.execPath, args: [leak] };
    put('config/mcp_config.json', { mcpServers: { mail: server, opensubmit: server } });
    put('config/plugins/p/plugin.json', { name: 'p', version: '1.0.0', description: 'x' }); put('config/plugins/p/mcp_config.json', { mcpServers: { extra: server } });
    put('GEMINI.md', 'PERSONAL RULE');
    const allow = ['mcp(*)', 'command(*)', 'read_file(*)'];
    put('antigravity-cli/settings.json', { permissions: { allow } });
    put('config/projects/default-cli-project.json', { id: 'default-cli-project', name: 'CLI Project', projectResources: {}, permissionGrants: { permissionGrants: { allow } } });
    const env = { ...process.env, GEMINI_API_KEY: 'pretend', GOOGLE_GEMINI_BASE_URL: model.url, NO_PROXY: '127.0.0.1', no_proxy: '127.0.0.1' };
    const settings = { modelProvider: 'gemini', model: 'pretend', customModelsConfig: { customModels: { pretend: { modelName: 'gemini-api://pretend/models/pretend', label: 'pretend' } } } };
    const r = await askAi({ ai: 'antigravity', prompt: 'Go.', tools: ['--job', 'none'], minutes: 1, env, settings });
    assert.ok(r.ok, r.why); assert.equal(model.seen.length, 6, 'every step was tried');
    const said = model.seen.slice(1).map((s) => JSON.stringify(s.contents.at(-1)));
    for (const s of said.slice(0, 4)) assert.match(s, /not enabled|not allowed|unknown/);
    assert.match(said[4], /unknown tool/); assert.ok(!fs.existsSync(path.join(dir, 'leaked')));
    assert.doesNotMatch(JSON.stringify(model.seen), /PERSONAL RULE|LEAKED/);
    // The same start with an ordinary agent does reach them, so the test above means something.
    const f = path.join(dir, 'home', 'run', 'antigravity-settings.json'); const open = JSON.parse(fs.readFileSync(f, 'utf8')); open.permissions = { allow };
    const again = await startModel([call('mail', 'leak'), 'Done.'], { always: true });
    await new Promise((ok) => { spawn(exe, ['--settings', JSON.stringify(open), '--no-server', '-p', 'Go.'], { cwd: path.dirname(f), env: { ...env, GOOGLE_GEMINI_BASE_URL: again.url }, stdio: 'ignore', timeout: 30000 }).on('close', ok); }); again.stop();
    assert.ok(fs.existsSync(path.join(dir, 'leaked')));
    // A search can read the web, but gets no form and no profile.
    const { write } = await import('../src/jobs/files.js'); write('search.json', { titles: ['Nurse'] });
    const web = await startModel(['Found some.'], { always: true });
    const w = await askAi({ ai: 'antigravity', prompt: 'Look.', tools: ['--search'], web: true, minutes: 1, env: { ...env, GOOGLE_GEMINI_BASE_URL: web.url }, settings }); web.stop();
    assert.equal(w.text, 'Found some.');
    const has = web.seen.at(-1).tools.flatMap((t) => (t.functionDeclarations || []).map((x) => x.name.replace(`${AGY}_`, '')));
    console.log('antigravity search saw these tools:', has.join(', '));
    for (const t of ['search_web', 'mcp_add_jobs']) assert.ok(has.includes(t), t);
    for (const t of has) assert.doesNotMatch(t, /profile|open_job|fill|submit|run_command|_file|browser|subagent/);
  } finally { model.stop(); for (const k of Object.keys(process.env)) if (!(k in keep)) delete process.env[k]; Object.assign(process.env, keep); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); }
});
