// Starts the person's own Claude Code, Codex or Antigravity with nobody there to answer it.
// It runs the program they installed, signed in the way they signed in. OpenSubmit never sees or passes on that sign-in.
// Each start gets one job and OpenSubmit's form tools, and nothing else: no files, no commands, no web, no other connected apps.
// The search for jobs is a separate start (web). It can read the web, so it gets no form and nothing private.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { home } from '../store.js';
import { findAgy, onPath } from '../setup.js';
import { searchTask } from '../jobs/task.js';
import { ALONE, ALONE_RULES, SEARCH_RULES } from '../server.js';
import { prepareCliLaunch } from '../vendor/career-ops/web/src/lib/cli-launch.mjs';

const win = process.platform === 'win32';
const cli = path.resolve(import.meta.dirname, '..', 'cli.js');
// An empty folder, so no project's own instructions or settings get in.
const emptyRoom = () => { const d = path.join(home(), 'run'); fs.mkdirSync(d, { recursive: true, mode: 0o700 }); return d; };

export function claudeArgs(server, { model, web = false, dir = emptyRoom() } = {}) {
  const f = path.join(dir, 'claude-tools.json'); // a file, so it stays off the command line, where other programs can read it
  fs.writeFileSync(f, JSON.stringify({ mcpServers: { opensubmit: { command: server[0], args: server.slice(1), env: serverEnv() } } }), { mode: 0o600 });
  return ['-p', '--output-format', 'json', '--mcp-config', f, '--strict-mcp-config', '--tools', web ? 'WebSearch,WebFetch' : '', '--allowedTools', `mcp__opensubmit${web ? ',WebSearch,WebFetch' : ''}`,
    '--permission-mode', 'dontAsk', '--disable-slash-commands', '--no-session-persistence', ...(model ? ['--model', model] : [])];
}
// Single quotes make these plain TOML words, so backslashes in a Windows path are safe.
const toml = (s) => { if (s.includes("'")) throw new Error(`Codex can't be started from a folder with ' in its name: ${s}`); return `'${s}'`; };
export function codexArgs(server, { model, web = false, extra = [] } = {}) {
  const set = (k, v) => ['-c', `mcp_servers.opensubmit.${k}=${v}`];
  return ['exec', '--skip-git-repo-check', '--ephemeral', '--ignore-user-config', '--sandbox', 'read-only', '--json',
    ...CODEX_OFF.flatMap((x) => ['--disable', x]), '-c', `web_search='${web ? 'live' : 'disabled'}'`,
    ...set('command', toml(server[0])), ...set('args', `[${server.slice(1).map(toml).join(',')}]`),
    ...set('env', `{${Object.entries(serverEnv()).map(([k, v]) => `${k}=${toml(v)}`).join(',')}}`),
    ...set('default_tools_approval_mode', "'approve'"), ...set('tool_timeout_sec', '900'), ...set('startup_timeout_sec', '60'), ...set('required', 'true'),
    ...(model ? ['--model', model] : []), ...extra, '-'];
}
const CODEX_OFF = ['shell_tool', 'apps', 'plugins', 'multi_agent', 'goals', 'view_image'];
// Antigravity has no switch for "these tools only", so the empty folder gets an agent that has nothing else, and settings that
// count for this run alone. Checked with the real program (test/real-ai.test.js):
// - An agent with no default parts has no shell, files or browser.
// - One that names its own mcpServers can't reach any other connected app, even if the person once chose "always allow".
//   Permission rules alone don't do that: read_resource ignores them. OpenSubmit is named nowhere else, so if a new version
//   ever stopped reading that line, the run would have no tools at all instead of too many.
// - permissions here replace the ones in the person's own settings.
export const AGY = 'opensubmit_run'; // not "opensubmit", which is the one that lets the AI speak for the person
export function agyArgs(server, { model, web = false, dir = emptyRoom(), settings = {} } = {}) {
  const put = (name, text) => { const f = path.join(dir, name); fs.mkdirSync(path.dirname(f), { recursive: true, mode: 0o700 }); fs.writeFileSync(f, text, { mode: 0o600 }); return f; };
  const names = web ? searchTask()?.tools || [] : [...ALONE, 'finish_job'];
  // eager: shown to the AI from the start. Otherwise it has to read a file to learn how a tool works, and it can't read files.
  const tools = { name: AGY, command: server[0], args: server.slice(1), env: serverEnv(), timeoutSeconds: 900, tools: Object.fromEntries(names.map((n) => [n, { eager: true }])) };
  put('.agents/agents/opensubmit.md', `---\nname: opensubmit\ndescription: Works for OpenSubmit with nobody there.\nexcludeDefaultComponents: true\nsubagent: false\nmcpServers: ${JSON.stringify([tools])}\ntools: [${web ? 'search_web, read_url_content' : ''}]\n---\n${web ? SEARCH_RULES : ALONE_RULES}\n`);
  const f = put('antigravity-settings.json', JSON.stringify({ ...settings, trustedWorkspaces: [dir], permissions: {
    allow: [`mcp(${AGY}/*)`, ...(web ? ['read_url(*)'] : [])], deny: ['command(*)', 'read_file(*)', 'write_file(*)', 'execute_url(*)', ...(web ? [] : ['read_url(*)'])],
  } }));
  // The job goes in through stdin, so other programs can't read it off the command line.
  return ['--settings', f, '--agent', 'opensubmit', '--no-server', '--disable-slash-commands', ...(model ? ['--model', model] : []), '--input-format', 'stream-json', '--output-format', 'stream-json', '-p', ''];
}
const agyInput = (prompt) => `${JSON.stringify({ event: 'user', message: { content: prompt } })}\n`;
// None of these programs passes its own settings on to the tools it starts.
const serverEnv = () => Object.fromEntries(['OPENSUBMIT_HOME', 'OPENSUBMIT_CHROME', 'OPENSUBMIT_HEADLESS', 'OPENSUBMIT_NO_SANDBOX', 'DISPLAY', 'WAYLAND_DISPLAY', 'XAUTHORITY', 'DBUS_SESSION_BUS_ADDRESS', 'XDG_RUNTIME_DIR'].filter((k) => process.env[k]).map((k) => [k, process.env[k]]));

const stop = (p) => {
  if (win) { spawnSync('taskkill', ['/pid', String(p.pid), '/T', '/F'], { windowsHide: true }); return; }
  const end = (sig) => { try { process.kill(-p.pid, sig); } catch { /* already gone */ } };
  end('SIGTERM'); setTimeout(() => end('SIGKILL'), 10000).unref();
};
function start(exe, args, input, { minutes, env, cwd }) {
  return new Promise((done) => {
    const run = prepareCliLaunch(exe, args);
    const p = spawn(run.command, run.args, { cwd, env, windowsHide: true, detached: !win });
    let out = ''; let err = ''; let late = false;
    const t = setTimeout(() => { late = true; stop(p); }, minutes * 60000);
    const quit = () => stop(p); process.once('exit', quit);
    p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { err = (err + d).slice(-20000); });
    p.stdin.on('error', () => {}); p.stdin.end(input);
    let over = false;
    const end = (code, e) => { if (over) return; over = true; clearTimeout(t); process.removeListener('exit', quit); done({ code, out, err: e ? e.message : err, late }); };
    p.on('error', (e) => end(1, e)); p.on('close', (c) => end(c));
  });
}

const firstLine = (s) => String(s || '').split('\n').map((l) => l.trim()).find(Boolean)?.slice(0, 300) || 'it gave no reason';
export const NAMES = { claude: 'Claude Code', codex: 'Codex', antigravity: 'Antigravity', local: 'A model on this computer' };

// The command each one is started with.
export const COMMAND = { claude: 'claude', codex: 'codex', antigravity: 'agy' };
export const findAi = (ai) => (ai === 'antigravity' ? findAgy() : onPath(COMMAND[ai]));

// Gives { ok, late, why, text }. ok only means the AI itself worked. What happened to the job is in the application log.
export async function askAi({ ai, model, prompt, tools = [], web = false, minutes = 20, env = process.env, extra, settings }) {
  const exe = findAi(ai);
  if (!exe) return { ok: false, why: `${NAMES[ai]} was not found. If you moved or reinstalled it, set the schedule again.` };
  const server = [process.execPath, cli, 'mcp', ...tools]; const cwd = emptyRoom();
  const args = ai === 'claude' ? claudeArgs(server, { model, web }) : ai === 'antigravity' ? agyArgs(server, { model, web, settings }) : codexArgs(server, { model, web, extra });
  // Claude Code would otherwise move a slow form step to the background, and its answer would be lost.
  const r = await start(exe, args, ai === 'antigravity' ? agyInput(prompt) : prompt, { minutes, cwd, env: { ...env, CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: '1' } });
  if (r.late) return { ok: false, late: true, why: `It took longer than ${minutes} minutes` };
  return { claude: readClaude, codex: readCodex, antigravity: readAgy }[ai](r);
}
export function readClaude({ code, out, err }) {
  let j = null; try { j = JSON.parse(out); if (Array.isArray(j)) j = j.findLast((x) => x.type === 'result'); } catch { /* not started properly */ }
  return j && !j.is_error && code === 0 ? { ok: true, text: j.result || '' } : { ok: false, why: `Claude Code stopped: ${firstLine(j?.result || err || out)}` };
}
export function readCodex({ code, out, err }) {
  const all = out.split('\n').flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
  const bad = all.findLast((e) => e.type === 'turn.failed' || e.type === 'error');
  if (code === 0 && all.some((e) => e.type === 'turn.completed')) return { ok: true, text: all.findLast((e) => e.item?.type === 'agent_message')?.item.text || '' };
  return { ok: false, why: `Codex stopped: ${firstLine(bad?.error?.message || bad?.message || err)}` };
}
export function readAgy({ code, out, err }) {
  const all = out.split('\n').flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
  const r = all.findLast((e) => e.event === 'result')?.result;
  if (code === 0 && r?.status === 'SUCCESS') return { ok: true, text: (r.response || '').trim() };
  return { ok: false, why: `Antigravity stopped: ${firstLine(r?.error || err || out)}` };
}
