// opensubmit schedule / run / summary / finish
import fs from 'node:fs';
import { openQuestions } from '../facts.js';
import { change, read, write } from '../jobs/files.js';
import { loadSearch } from '../jobs/search.js';
import { loadConfig, saveConfig } from '../store.js';
import { writeLauncher } from '../setup.js';
import { askAi, COMMAND, findAi, NAMES } from './ai.js';
import { chromeProblem, notReady, run, runs } from './run.js';
import { launcher, logFile, notify, system } from './system.js';
import { isDue, parseDays, parseTime, sayDays } from './times.js';
import path from 'node:path';

// The computer's scheduler starts programs without the person's usual settings, so the ones a run needs are kept.
const KEEP = ['PATH', 'DISPLAY', 'WAYLAND_DISPLAY', 'XAUTHORITY', 'OPENSUBMIT_CHROME', 'CODEX_HOME', 'CLAUDE_CONFIG_DIR'];
const keepEnv = () => Object.fromEntries(KEEP.filter((k) => process.env[k] || (k === 'PATH' && process.env.Path)).map((k) => [k, process.env[k] || process.env.Path]));
const useEnv = (plan) => { for (const [k, v] of Object.entries(plan.env || {})) if (k === 'PATH' || !process.env[k]) process.env[k] = v; };

const found = async () => {
  const l = ['claude', 'codex', 'antigravity'].filter(findAi);
  try { await (await import('../local.js')).findModel(); l.push('local'); } catch { /* none is running */ }
  return l;
};

// Can everything start without anyone there? This is what the scheduler itself runs once, right after it is set.
export async function check(plan) {
  const bad = notReady(plan) || await chromeProblem();
  if (bad) return bad;
  if (plan.ai === 'local') { try { await (await import('../local.js')).findModel({ url: plan.url, model: plan.model }); return null; } catch (e) { return e.message; } }
  const r = await askAi({ ai: plan.ai, model: plan.model, prompt: 'Reply with the word ready. Do not use any tool.', tools: ['--job', 'none'], minutes: 2 });
  return r.ok ? null : `${r.why}. Open ${COMMAND[plan.ai]} in a terminal once and check that it answers.`;
}

async function status(say) {
  const plan = loadConfig().schedule;
  if (!plan) return say('No schedule yet. To run every day at 8 in the morning: opensubmit schedule 8:00');
  say(`Runs ${sayDays(plan.days)} at ${plan.time} with ${NAMES[plan.ai]}, while your computer is on and you are logged in.`);
  if (!system().exists()) say('But your computer\'s scheduler no longer has it. Set it again with "opensubmit schedule".');
  say(`Auto-submit is ${loadConfig().auto_submit ? 'on, so it sends applications by itself' : 'off, so it fills them in and leaves Submit to you'}. "opensubmit schedule off" stops the runs.`);
  const last = runs().at(-1); if (last) say(`Last run, ${new Date(last.started).toLocaleString()}: ${last.message}`);
}

export async function scheduleCommand(args, say, person) {
  const opt = (n) => { const i = args.indexOf(`--${n}`); return i < 0 ? undefined : args[i + 1]; };
  const first = args[0]?.startsWith('--') ? undefined : args[0];
  if (first === 'off') { system().remove(); saveConfig({ schedule: undefined }); return say('Off. Nothing runs by itself any more.'); }
  if (!args.length) return status(say);
  // A schedule is a standing permission, so an AI running commands for the person can't give it.
  if (!process.stdin.isTTY) { process.exitCode = 1; return say('Only you can set a schedule. Run this yourself in a terminal.'); }
  const old = loadConfig().schedule || {};
  const time = parseTime(first || old.time); const days = parseDays(opt('days') || (old.days ? old.days.map((d) => ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'][d]).join(',') : ''));
  if (!time) throw new Error('Give a time, such as: opensubmit schedule 8:00   or   opensubmit schedule 7:30pm --days weekdays');
  if (!days) throw new Error('--days takes "weekdays", "daily", or days such as mon,wed,fri');
  const minutes = Number(opt('minutes')) || old.minutes || 30;
  const have = await found(); let ai = opt('with') || (have.includes(old.ai) ? old.ai : have.length === 1 ? have[0] : undefined);
  if (!have.length) throw new Error('No AI was found. Install Claude Code, Codex or the Antigravity command line (agy), or start Ollama or LM Studio with a model loaded.');
  return person(async (ask) => {
    while (!have.includes(ai)) {
      have.forEach((x, i) => say(`  ${i + 1}. ${NAMES[x]}`));
      ai = have[Number(await ask('Which AI should do the work? Type a number: ')) - 1];
    }
    const plan = { time, days, minutes, ai, model: opt('model') || (old.ai === ai ? old.model : undefined), url: opt('url') || old.url, since: Date.now(), env: keepEnv() };
    const bad = notReady(plan); if (bad) throw new Error(bad);
    const s = loadSearch(); const auto = loadConfig().auto_submit;
    say(`\nThis runs ${sayDays(days)} at ${time} with ${NAMES[ai]}, while your computer is on and you are logged in. If it was asleep or off, it starts when you're back that day.`);
    say(`Each time it looks for jobs for up to ${minutes} minutes, then works through the ones that fit${s.daily_cap ? `, ${s.daily_cap} a day at most` : ', for up to six hours. There is no limit on how many. To set one: opensubmit search --daily_cap 20'}.`);
    say(auto ? 'Auto-submit is ON: it sends applications while nobody is looking. Anything it isn\'t sure of waits for you.' : 'Auto-submit is off: it fills applications in and sends nothing. You finish them with "opensubmit finish".');
    if (ai === 'local' && auto) say('Models on your own computer make more mistakes, and nobody checks their answers before they are sent. Turning auto-submit off is safer.');
    if (ai === 'claude') say('It uses your Claude plan\'s normal limits, the same ones you use yourself.');
    if (ai === 'codex') say('It uses your own Codex sign-in. OpenAI recommends an API key for automatic runs, so check that your plan is meant for this.');
    if (ai === 'antigravity') say('It uses your Google plan\'s normal limits. Google\'s terms allow starting its own program this way, but don\'t say how much running with nobody there is fine.');
    say('Chrome will open by itself during a run. Leave that window alone.');
    if ((await ask('Type yes to start this schedule: ')).trim().toLowerCase() !== 'yes') return say('Nothing was changed.');
    if (!fs.existsSync(launcher())) writeLauncher(path.resolve(import.meta.dirname, '..', 'cli.js'));
    write('check.json', { asked: Date.now() });
    saveConfig({ schedule: plan });
    let how; try { how = system().add(plan); } catch (e) { saveConfig({ schedule: undefined }); throw e; }
    say(`✓ Set with ${how}. Trying it once now, without applying to anything. If your computer asks to allow something, allow it.`);
    const why = await tryOnce(plan);
    if (why) { process.exitCode = 1; return say(`✗ The schedule is set, but a run would fail: ${why}`); }
    say('✓ It works. "opensubmit summary" tells you what each run did.');
  });
}

// Lets the real scheduler start the check, because it may see less than this terminal does.
async function tryOnce(plan) {
  if (system().start()) {
    for (let i = 0; i < 180; i++) {
      await new Promise((r) => { setTimeout(r, 1000); });
      const c = read('check.json', {}); if (c.done) return c.why;
    }
    write('check.json', {});
    return `the scheduler did not finish the test in 3 minutes. Look in ${logFile()}.`;
  }
  write('check.json', {});
  return check(plan);
}

export async function runCommand(args, say) {
  const plan = loadConfig().schedule; const scheduled = args.includes('--scheduled');
  if (scheduled) {
    if (!plan) return;
    useEnv(plan);
    const c = read('check.json', {});
    if (c.asked && !c.done && Date.now() - c.asked < 5 * 60000) { // the test right after setting it
      // launchd starts this both by itself and when asked, so only the first one does the test.
      if (!change('check.json', {}, (x) => { if (x.taken) return false; x.taken = true; return true; })) return;
      return write('check.json', { done: true, why: await check(plan).catch((e) => e.message) });
    }
    if (!isDue(plan, runs())) return;
    say(`\n${new Date().toLocaleString()}`);
  } else if (!plan) throw new Error('Set a schedule first, so OpenSubmit knows which AI to use: opensubmit schedule 8:00');
  const r = await run({ scheduled, plan, say });
  say(`\n${r.message}`);
  if (scheduled && r.state !== 'busy') notify(r.message);
  if (['failed', 'busy'].includes(r.state)) process.exitCode = 1;
}

export function summaryCommand(say) {
  const r = runs().at(-1);
  if (!r) return say('No runs yet.');
  say(`${new Date(r.started).toLocaleString()}\n${r.message}`);
  const LABEL = { submitted: 'Sent', ready: 'Filled in, ready for you to submit', needs_user: 'Needs you', waiting: 'Waiting for your answer', unclear: 'Submit was pressed, but no confirmation was seen. Check your email', refused: 'The site did not accept it', skipped: 'Passed over', closed: 'Closed' };
  const open = openQuestions(); if (open.length) say(`\nQuestions for you:\n${open.map((q) => `  ${q.question}`).join('\n')}\nAnswer them with "opensubmit finish" or on the page from "opensubmit tracker".`);
  for (const j of r.jobs || []) say(`\n${LABEL[j.state] || j.state}: ${j.title}, ${j.company}\n  ${j.url}${j.note ? `\n  ${j.note}` : ''}`);
}
