import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const win = process.platform === 'win32';
const cli = path.join(import.meta.dirname, '../src/cli.js');
const setup = await import('../src/setup.js');
const keep = { ...process.env };
let dir;

// A home folder with a space and an apostrophe, because real people have those.
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "open submit o'rao "));
  Object.assign(process.env, { OPENSUBMIT_HOME: path.join(dir, 'home'), CODEX_HOME: path.join(dir, 'codex') });
  process.env.HOME = dir; process.env.USERPROFILE = dir; // so it never touches this computer's own Antigravity
  for (const d of ['home', 'codex', 'bin']) fs.mkdirSync(path.join(dir, d));
});
afterEach(() => { for (const k of Object.keys(process.env)) if (!(k in keep)) delete process.env[k]; Object.assign(process.env, keep); fs.rmSync(dir, { recursive: true, force: true }); });

// Stands in for claude and codex: writes down the arguments it was given.
const fake = (name) => {
  const js = path.join(dir, 'bin', `${name}.js`); const out = path.join(dir, `${name}.txt`);
  fs.writeFileSync(js, `require('fs').appendFileSync(${JSON.stringify(out)}, JSON.stringify(process.argv.slice(2)) + '\\n')`);
  const p = path.join(dir, 'bin', win ? `${name}.cmd` : name);
  fs.writeFileSync(p, win ? `@"${process.execPath}" "${js}" %*\r\n` : `#!/bin/sh\nexec '${process.execPath}' "${js}" "$@"\n`, { mode: 0o755 });
  return () => fs.readFileSync(out, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
};

test('a copy made by npx is moved somewhere permanent, and a normal one is left where it is', () => {
  const from = path.join(dir, '_npx', 'abc', 'node_modules', 'opensubmit');
  for (const v of ['1', '2']) {
    fs.mkdirSync(path.join(from, 'src'), { recursive: true });
    fs.writeFileSync(path.join(from, 'package.json'), '{"name":"opensubmit","version":"0.1.0"}');
    fs.writeFileSync(path.join(from, 'package-lock.json'), '{"name":"opensubmit","version":"0.1.0","lockfileVersion":3,"packages":{"":{"name":"opensubmit","version":"0.1.0"}}}');
    fs.writeFileSync(path.join(from, 'src', 'cli.js'), v);
    const to = setup.installCopy(from);
    assert.equal(to, path.join(setup.appDir(), 'node_modules', 'opensubmit'));
    assert.equal(fs.readFileSync(path.join(to, 'src', 'cli.js'), 'utf8'), v);
  }
  const clone = path.join(dir, 'clone'); assert.equal(setup.installCopy(clone), clone);
});

test('every package has an exact version and a fingerprint', () => {
  const at = (f) => JSON.parse(fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'));
  const p = at('package.json'); const { packages } = at('package-lock.json');
  assert.deepEqual(packages[''].dependencies, p.dependencies);
  for (const [k, v] of Object.entries(p.dependencies)) assert.match(v, /^\d+\.\d+\.\d+$/, k);
  for (const [k, v] of Object.entries(packages)) if (k) { assert.match(v.integrity || '', /^sha512-/, k); assert.match(v.resolved, /^https:\/\/registry\.npmjs\.org\//, k); assert.ok(!v.hasInstallScript, k); }
});

test('the short command runs, passes its arguments on, and works in a folder with odd characters', () => {
  const code = path.join(dir, 'show args.js'); fs.writeFileSync(code, 'console.log(JSON.stringify(process.argv.slice(2)))');
  const me = setup.writeLauncher(code);
  const r = win ? spawnSync(`"${me}" log "two words"`, { shell: true, encoding: 'utf8' }) : spawnSync(me, ['log', 'two words'], { encoding: 'utf8' });
  assert.deepEqual(JSON.parse(r.stdout), ['log', 'two words']);
});

test('Claude Code and Codex are given the full path to OpenSubmit', () => {
  const claude = fake('claude'); const codex = fake('codex');
  process.env.PATH = path.join(dir, 'bin') + path.delimiter + path.dirname(process.execPath);
  const { done } = setup.connect(cli);
  assert.deepEqual(done.filter((d) => d.name !== 'Antigravity').map((d) => [d.name, d.ok]), [['Claude Code', true], ['Codex', true]]);
  const c = claude().at(-1); assert.deepEqual(c.slice(0, 6), ['mcp', 'add', '--scope', 'user', 'opensubmit', '--']); assert.deepEqual(c.slice(-2), [cli, 'mcp']);
  const x = codex().at(-1); assert.deepEqual(x.slice(0, 4), ['mcp', 'add', 'opensubmit', '--']); assert.deepEqual(x.slice(-2), [cli, 'mcp']);
});

test('Antigravity is connected through its own settings file, and nothing else in there changes', () => {
  process.env.PATH = path.join(dir, 'bin') + path.delimiter + path.dirname(process.execPath);
  const f = path.join(dir, '.gemini', 'config', 'mcp_config.json'); const at = () => JSON.parse(fs.readFileSync(f, 'utf8'));
  const go = () => setup.connect(cli).done.find((d) => d.name === 'Antigravity');
  fs.mkdirSync(path.join(dir, '.gemini', 'antigravity'), { recursive: true }); // what the app leaves the first time it opens
  let d = go(); assert.ok(d.ok); assert.equal(d.start, 'the Antigravity app');
  assert.deepEqual(at().mcpServers.opensubmit.args, [cli, 'mcp']); assert.equal(at().mcpServers.opensubmit.timeoutSeconds, 900);
  fs.writeFileSync(f, JSON.stringify({ other: 1, mcpServers: { mail: { command: 'mail' }, opensubmit: { command: 'old', args: ['old'], timeoutSeconds: 1200, disabledTools: ['submit'] } } }));
  fake('agy'); d = go(); assert.ok(d.ok); assert.equal(d.start, 'agy');
  const { opensubmit, mail } = at().mcpServers; assert.equal(at().other, 1); assert.deepEqual(mail, { command: 'mail' });
  assert.deepEqual([opensubmit.args, opensubmit.timeoutSeconds, opensubmit.disabledTools], [[cli, 'mcp'], 1200, ['submit']]);
  for (const bad of ['{ // mine\n}', '[]', '{"mcpServers": []}']) { fs.writeFileSync(f, bad); assert.equal(go().ok, false); assert.equal(fs.readFileSync(f, 'utf8'), bad); }
});

test('Codex gets more time per tool, and the rest of its settings stay as they were', () => {
  const f = path.join(dir, 'codex', 'config.toml');
  const before = 'model = "x"\n\n[mcp_servers.opensubmit]\ncommand = "node"\n\n[mcp_servers.other]\ntool_timeout_sec = 5\n';
  fs.writeFileSync(f, before);
  setup.codexTimeout(f); setup.codexTimeout(f);
  assert.equal(fs.readFileSync(f, 'utf8'), before.replace('opensubmit]\n', 'opensubmit]\ntool_timeout_sec = 900\n'));
});

test('only a person at a terminal can switch auto-submit on', () => {
  const go = (...a) => spawnSync(process.execPath, [cli, ...a], { encoding: 'utf8', input: 'yes\n' });
  const r = go('auto-submit', 'on');
  assert.equal(r.status, 1); assert.match(r.stdout, /Only you/);
  assert.match(go('auto-submit').stdout, /Auto-submit is off/);
  assert.ok(!fs.existsSync(path.join(process.env.OPENSUBMIT_HOME, 'config.json')));
});

test('visa and personal questions: saved once, skippable, and only real choices count', { skip: !fs.existsSync(new URL('../src/standing.js', import.meta.url)) && 'src/standing.js is not here yet' }, async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'opensubmit-standing-'));
  const before = process.env.OPENSUBMIT_HOME; process.env.OPENSUBMIT_HOME = home;
  try {
    const { askStanding } = await import('../src/setup.js');
    const { loadStanding, QUESTIONS } = await import('../src/standing.js');
    const go = async (replies) => { let q; await askStanding((l) => { q = QUESTIONS.find((x) => l.trim() === x.ask) || q; }, async () => (replies[q.key] || []).shift() || ''); };
    await go({ country: ['United States'], sponsorship: ['maybe', '2'], gender: ['woman'] });
    assert.deepEqual(loadStanding(), { country: 'United States', sponsorship: 'No', gender: 'Woman' }); // the rest were skipped
    await go({ gender: ['clear'] });
    assert.deepEqual(loadStanding(), { country: 'United States', sponsorship: 'No' });
  } finally { if (before === undefined) delete process.env.OPENSUBMIT_HOME; else process.env.OPENSUBMIT_HOME = before; fs.rmSync(home, { recursive: true, force: true }); }
});

test('setup offers auto-submit, and only the word yes switches it on', async () => {
  const { loadConfig } = await import('../src/store.js');
  for (const [reply, on] of [['', false], ['y', false], ['no', false], ['1', false], [' Yes ', true]]) {
    await setup.askAutoSubmit(() => {}, async () => reply);
    assert.equal(loadConfig().auto_submit, on, `"${reply}"`);
  }
});
