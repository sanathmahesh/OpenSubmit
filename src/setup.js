// Gets OpenSubmit ready on this computer and connects it to the AI tools that are already here.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { home } from './store.js';

const win = process.platform === 'win32';
const pkgDir = path.resolve(import.meta.dirname, '..');
export const appDir = () => path.join(home(), 'app');

export const onPath = (name) => {
  const ends = win ? ['.exe', '.cmd', '.bat'] : [''];
  for (const d of (process.env.PATH || process.env.Path || '').split(path.delimiter).filter(Boolean)) {
    for (const e of ends) { const p = path.join(d, name + e); try { if (fs.statSync(p).isFile()) { if (!win) fs.accessSync(p, fs.constants.X_OK); return p; } } catch { /* keep looking */ } }
  }
  return null;
};

export const findChrome = () => {
  if (process.env.OPENSUBMIT_CHROME) return process.env.OPENSUBMIT_CHROME;
  const e = process.env;
  const spots = {
    darwin: ['/Applications', path.join(os.homedir(), 'Applications')].map((d) => `${d}/Google Chrome.app/Contents/MacOS/Google Chrome`),
    win32: [e.PROGRAMFILES, e['PROGRAMFILES(X86)'], e.LOCALAPPDATA].filter(Boolean).map((d) => path.join(d, 'Google', 'Chrome', 'Application', 'chrome.exe')),
  }[process.platform] || ['/opt/google/chrome/chrome'];
  return spots.find((p) => fs.existsSync(p)) || (win ? null : onPath('google-chrome') || onPath('google-chrome-stable'));
};

// .cmd files on Windows only run through a shell, so quote what goes in.
const run = (exe, args, timeout = 60000, cwd = undefined) => {
  const shell = win && /\.(cmd|bat)$/i.test(exe);
  const q = (s) => (/^[\w./:\\=@-]+$/.test(s) ? s : `"${s}"`);
  const r = spawnSync(shell ? q(exe) : exe, shell ? args.map(q) : args, { shell, cwd, encoding: 'utf8', timeout, windowsHide: true });
  return { ok: r.status === 0, out: `${r.stdout || ''}${r.stderr || ''}${r.error ? r.error.message : ''}`.trim() };
};

// The plain "node" on the PATH keeps working after Homebrew updates, where the full path would not.
const nodePath = () => { const n = onPath('node'); try { if (n && fs.realpathSync(n) === fs.realpathSync(process.execPath)) return n; } catch { /* use the full path */ } return process.execPath; };

// Build the new copy next to the old one, so a failure halfway leaves the old one working.
const swapIn = (fill) => {
  const next = `${appDir()}.new`;
  fs.rmSync(next, { recursive: true, force: true });
  fs.mkdirSync(next, { recursive: true });
  try { fill(next); } catch (e) { fs.rmSync(next, { recursive: true, force: true }); throw e; }
  fs.rmSync(appDir(), { recursive: true, force: true, maxRetries: 5 });
  fs.renameSync(next, appDir());
};

const npm = () => { const n = onPath('npm'); if (!n) throw new Error('npm is missing. It comes with Node: https://nodejs.org'); return n; };
const gotIt = (r, what) => { if (!r.ok) throw new Error(`${what}: ${r.out.split('\n').find((l) => /error/i.test(l)) || r.out || 'no answer'}`); };
// Puts OpenSubmit in place with exactly the packages it was tested with, each one checked against its fingerprint in package-lock.json.
// npm skips that list for anything installed from a link, and would take whatever version is newest that day.
const settleIn = (from, next) => {
  const to = path.join(next, 'node_modules', 'opensubmit'); const at = path.join(next, 'opensubmit'); // npm won't work inside a node_modules folder
  fs.cpSync(from, at, { recursive: true, filter: (p) => p !== path.join(from, 'node_modules') });
  gotIt(run(npm(), ['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'], 5 * 60000, at), 'Could not get the packages OpenSubmit needs');
  fs.rmSync(path.join(next, 'node_modules'), { recursive: true, force: true, maxRetries: 5 });
  fs.mkdirSync(path.dirname(to), { recursive: true }); fs.renameSync(at, to);
};

// npx keeps using the first copy it downloaded, so updates go through npm.
export const SOURCE = 'https://github.com/sanathmahesh/OpenSubmit/archive/refs/heads/main.tar.gz';
export function update(source = process.env.OPENSUBMIT_SOURCE || SOURCE) {
  if (path.relative(appDir(), pkgDir).startsWith('..')) throw new Error(`This copy runs from ${pkgDir}. Update it with "git pull" and "npm install" there.`);
  swapIn((next) => {
    const got = path.join(next, 'download'); fs.mkdirSync(got);
    // npm 12 and newer only installs from a link when told to.
    gotIt(run(npm(), ['install', '--prefix', got, '--allow-remote=all', '--prefer-online', '--no-audit', '--no-fund', '--ignore-scripts', source], 5 * 60000), 'Could not download the new version');
    settleIn(path.join(got, 'node_modules', 'opensubmit'), next);
    fs.rmSync(got, { recursive: true, force: true, maxRetries: 5 });
  });
  return JSON.parse(fs.readFileSync(path.join(appDir(), 'node_modules', 'opensubmit', 'package.json'), 'utf8')).version;
}

// npx runs from a temporary folder that npm may clear, so keep a copy that stays put.
export function installCopy(from = pkgDir) {
  const modules = path.dirname(from);
  if (path.basename(modules) !== 'node_modules' || !/[\\/]_npx[\\/]/.test(from)) return from;
  swapIn((next) => settleIn(from, next));
  return path.join(appDir(), 'node_modules', path.basename(from));
}

// A short command that works the same way wherever the code lives.
export function writeLauncher(cli) {
  const p = path.join(home(), win ? 'opensubmit.cmd' : 'opensubmit');
  const sh = (s) => `'${s.replace(/'/g, `'\\''`)}'`;
  fs.writeFileSync(p, win ? `@"${nodePath()}" "${cli}" %*\r\n` : `#!/bin/sh\nexec ${sh(nodePath())} ${sh(cli)} "$@"\n`, { mode: 0o755 });
  return p;
}

// Codex gives up on a tool after 60 seconds, and filling a long page can take longer.
export function codexTimeout(file = path.join(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'config.toml')) {
  const old = fs.readFileSync(file, 'utf8');
  const at = /^\[mcp_servers\.opensubmit\][^\n]*\n/m.exec(old);
  if (!at) return false;
  const rest = old.slice(at.index + at[0].length);
  if (/^tool_timeout_sec/m.test(rest.split(/^\[/m)[0])) return true;
  fs.writeFileSync(file, `${old.slice(0, at.index + at[0].length)}tool_timeout_sec = 900\n${rest}`);
  return true;
}

// Antigravity is an app, a code editor and a command (agy). All three read the same list of tools.
export const findAgy = () => onPath('agy') || [path.join(os.homedir(), '.local', 'bin', win ? 'agy.exe' : 'agy')].find((p) => fs.existsSync(p)) || null; // its installer uses this folder, which is often not on the PATH
const geminiDir = () => path.join(os.homedir(), '.gemini');
const agyTools = () => path.join(geminiDir(), 'config', 'mcp_config.json');
const hasAntigravity = () => Boolean(findAgy()) || ['/Applications', path.join(os.homedir(), 'Applications')].some((d) => process.platform === 'darwin' && ['Antigravity.app', 'Antigravity IDE.app'].some((a) => fs.existsSync(path.join(d, a))))
  || ['antigravity', 'antigravity-ide', 'antigravity-cli'].some((d) => fs.existsSync(path.join(geminiDir(), d))); // it makes these the first time it opens
// Written straight to the file, because "agy mcp add" can't set the time limit and people with only the app don't have it.
export function connectAntigravity(cmd, file = agyTools()) {
  let all = {};
  if (fs.existsSync(file)) {
    const old = fs.readFileSync(file, 'utf8');
    try { all = old.trim() ? JSON.parse(old) : {}; } catch { all = null; }
    if (!all || typeof all !== 'object' || Array.isArray(all) || (all.mcpServers !== undefined && (!all.mcpServers || typeof all.mcpServers !== 'object' || Array.isArray(all.mcpServers)))) return { ok: false, out: `${file} could not be read, so it was left alone. Fix it and run setup again.` };
  }
  const mine = all.mcpServers?.opensubmit;
  // It gives up on a tool after 3 minutes, and a long page can take longer. It looks tools up only when it needs them, so
  // open_job is always in front of it: otherwise it may reach for its own browser.
  const entry = { timeoutSeconds: 900, ...mine, command: cmd[0], args: cmd.slice(1), tools: { open_job: { eager: true }, ...mine?.tools } };
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${JSON.stringify({ ...all, mcpServers: { ...all.mcpServers, opensubmit: entry } }, null, 2)}\n`);
  } catch (e) { return { ok: false, out: e.message }; }
  return { ok: true, out: '' };
}

export function connect(cli) {
  const cmd = [nodePath(), cli, 'mcp'];
  const done = [];
  const claude = onPath('claude'); const codex = onPath('codex');
  if (claude) {
    run(claude, ['mcp', 'remove', '--scope', 'user', 'opensubmit']); // an older copy, if there is one
    done.push({ name: 'Claude Code', start: 'claude', ...run(claude, ['mcp', 'add', '--scope', 'user', 'opensubmit', '--', ...cmd]) });
  }
  if (codex) {
    const r = run(codex, ['mcp', 'add', 'opensubmit', '--', ...cmd]);
    if (r.ok) { try { codexTimeout(); } catch { /* the default still works for short pages */ } }
    done.push({ name: 'Codex', start: 'codex', ...r });
  }
  if (hasAntigravity()) done.push({ name: 'Antigravity', start: findAgy() ? 'agy' : 'the Antigravity app', ...connectAntigravity(cmd) });
  return { done, json: { opensubmit: { command: cmd[0], args: cmd.slice(1) } } };
}

export async function chromeOpens(executablePath) {
  const { chromium } = await import('playwright-core');
  const b = await chromium.launch({ executablePath, headless: true, timeout: 30000 });
  const v = b.version(); await b.close();
  return v;
}

// Visa, salary and personal questions: asked once, by code, in a terminal only the person can type in.
export async function askStanding(say, ask) {
  if (!fs.existsSync(new URL('./standing.js', import.meta.url))) return false;
  const { QUESTIONS, NEEDS_COUNTRY, oneCountry, loadStanding, saveStanding } = await import('./standing.js');
  const saved = { ...loadStanding() };
  say('\nMost applications ask these. Answer once and OpenSubmit reuses your answers. They stay on this computer.\nPress Enter to skip one, and OpenSubmit will stop and ask you whenever a form needs it.');
  for (const q of QUESTIONS) {
    // Without a country these answers can't be used, so don't ask for nothing.
    if (NEEDS_COUNTRY.includes(q.key) && !oneCountry(saved.country)) continue;
    say(`\n${q.ask}`);
    (q.options || []).forEach((o, i) => say(`  ${i + 1}. ${o}`));
    for (;;) {
      let t = (await ask(saved[q.key] ? `Your answer (Enter keeps "${saved[q.key]}", "clear" removes it): ` : 'Your answer: ')).trim();
      if (!t && q.key === 'country' && !oneCountry(saved.country)) say('Skipped. OpenSubmit will ask you about visas, moving and salary each time a form does. "opensubmit answers" changes that.');
      if (!t) break;
      if (/^clear$/i.test(t)) { delete saved[q.key]; break; }
      if (q.key === 'country' && /^(usa?|uk)$/i.test(t)) t = t.toUpperCase(); // "us" on its own is an ordinary word
      if (q.key === 'country' && !oneCountry(t)) { say('Type the name of one country, such as United States, or press Enter to skip.'); continue; }
      const pick = q.options && (q.options[Number(t) - 1] || q.options.find((o) => o.toLowerCase() === t.toLowerCase()));
      if (q.options && !pick) { say(`Type a number from 1 to ${q.options.length}, or press Enter to skip.`); continue; }
      saved[q.key] = pick || t; break;
    }
  }
  saveStanding(saved);
  return true;
}

// The one switch that lets OpenSubmit send applications. Only the whole word yes turns it on; Enter leaves it off.
export async function askAutoSubmit(say, ask) {
  const { saveConfig } = await import('./store.js');
  say(`\nShould OpenSubmit press Submit for you?
- It only does when every required box is filled, every box reads back right, and the page shows no errors or CAPTCHA.
- If anything is off, it stops and says why, and you press Submit.
- A sent application can't be taken back, and some companies only accept one per job.
- If you're not sure, leave it off, check a few applications yourself first, then switch it on.`);
  const on = (await ask('Type yes to switch it on, or press Enter to press Submit yourself: ')).trim().toLowerCase() === 'yes';
  saveConfig({ auto_submit: on, asked_auto_submit: true });
  say(on ? '✓ Auto-submit is on. "auto-submit off" stops it.' : 'Auto-submit is off. "auto-submit on" starts it.');
}

export async function setup(say, ask) {
  say('Setting up OpenSubmit.\n');
  fs.mkdirSync(home(), { recursive: true, mode: 0o700 });
  let ready = true;

  const chrome = findChrome();
  if (!chrome) { ready = false; say('✗ Google Chrome is missing. Install it from https://www.google.com/chrome and run this again.'); } else {
    try { say(`✓ Chrome ${await chromeOpens(chrome)} opens`); } catch (e) { ready = false; say(`✗ Chrome is at ${chrome} but would not open: ${e.message.split('\n')[0]}`); }
  }

  const cli = path.join(installCopy(), 'src', 'cli.js');
  const file = writeLauncher(cli);
  const me = /[\s']/.test(file) ? `${win ? '& ' : ''}"${file}"` : file;
  say(`✓ Installed. Your files stay in ${home()}`);

  const { done, json } = connect(cli);
  for (const d of done) { if (!d.ok) ready = false; say(d.ok ? `✓ Connected to ${d.name}` : `✗ Could not connect to ${d.name}: ${d.out.split('\n')[0]}`); }
  const works = done.find((d) => d.ok);

  const { loadProfile, loadConfig, saveConfig } = await import('./store.js');
  let resume = loadConfig().resume;
  if (!loadProfile() && ask) {
    const { readResume } = await import('./resume.js');
    say('');
    for (;;) {
      const a = await ask(`Drag your resume (PDF or .docx) here and press Enter${resume ? `, or just Enter to keep ${resume}` : ', or just Enter to skip'}: `);
      if (!a.trim()) break;
      try { resume = (await readResume(a)).path; saveConfig({ resume }); say(`✓ Read ${path.basename(resume)}`); break; } catch (e) { say(e.message); }
    }
  }

  if (ask) await askStanding(say, ask);
  if (ask && !(loadConfig().auto_login && loadConfig().auto_login_sites === 'all')) await (await import('./accounts-cli.js')).askAutoLogin(say, ask);
  if (ask && loadConfig().auto_login && !loadConfig().asked_email_codes) await (await import('./accounts-cli.js')).askEmailCodes(say, ask);
  if (ask && !loadConfig().auto_submit && !loadConfig().asked_auto_submit) await askAutoSubmit(say, ask);

  say(`\n${ready ? 'Ready.' : 'Almost ready. Fix the ✗ lines above.'} What to do next:`);
  if (works) {
    say(`  1. Open a new terminal and start your AI: ${done.filter((d) => d.ok).map((d) => d.start).join(' or ')}`);
    say(loadProfile() ? '  2. Say: "Use OpenSubmit to apply to this job: <link>"' : '  2. Say: "Set up my OpenSubmit profile from my resume."\n  3. Then say: "Use OpenSubmit to apply to this job: <link>"');
  } else say(`  No Claude Code, Codex or Antigravity found here. With a model on this computer (Ollama, LM Studio):\n    ${me} apply <job link>`);
  say(`\nAnother app that supports MCP? Add this under "mcpServers":\n${JSON.stringify(json, null, 2)}`);
  say(`\nFor everything else: ${me} help`);
  return ready;
}
