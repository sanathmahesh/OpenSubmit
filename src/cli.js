#!/usr/bin/env node
if (Number(process.versions.node.split('.')[0]) < 22) { console.error(`OpenSubmit needs Node 22 or newer. This is ${process.version}. Get it from https://nodejs.org`); process.exit(1); }

const [cmd, ...args] = process.argv.slice(2);
const home = args.indexOf('--home'); if (cmd === 'run' && home >= 0) process.env.OPENSUBMIT_HOME = args[home + 1]; // the computer's scheduler can't set it
const arg = args.find((a, i) => !a.startsWith('--') && !['--model', '--url', '--forget'].includes(args[i - 1]));
const option = (n) => { const i = args.indexOf(`--${n}`); return i < 0 ? undefined : args[i + 1]; };
const say = (x) => console.log(typeof x === 'string' ? x : JSON.stringify(x, null, 2));
const person = async (run) => (await import('./ask.js')).person(run);
const useChrome = async () => { const c = (await import('./setup.js')).findChrome(); if (c) process.env.OPENSUBMIT_CHROME = c; };

const HELP = `opensubmit setup              get everything ready and connect your AI
opensubmit mcp                start it for your AI (setup does this for you)
opensubmit apply <job link>   apply with a model on this computer (Ollama, LM Studio, llama.cpp)
                              --model <name>  --url <http://localhost:11434/v1>
opensubmit fill <job link>    fill the basics with no AI at all
opensubmit profile            show your saved profile
opensubmit answers            your saved visa, salary and personal answers
opensubmit facts              what you told it that isn't in your resume (--forget "the question")
opensubmit resumes            your resumes, and the folder to put more in ("resumes open")
                              resumes add <file>   resumes use <name>   resumes use best
opensubmit tailoring          how freely your AI may fit your resume to each job
opensubmit tracker            every application and its status, on a page only you can open
opensubmit log                what you applied to, and what looks off
opensubmit results            how it is going: sent, stopped and why, corrected, time taken (--all)
opensubmit auto-login on      make accounts on job sites and sign in by itself
opensubmit accounts           which accounts it has (save, show or forget one with its job link)
opensubmit mail connect       read emailed codes from a Gmail inbox you choose ("mail off" stops it)
opensubmit sign-out           delete the saved Chrome logins
opensubmit auto-submit on     let it press Submit when everything checks out
opensubmit update             get the newest version

Finding jobs:
opensubmit search             show or change what you're looking for
opensubmit search "night shift warehouse work near Tulsa, OK"
                              the same in your own words, with a model on this computer
opensubmit find               look through every job board (--minutes 20 to stop early)
opensubmit jobs               the best matches so far (--limit 50)
opensubmit judge              have a model on this computer read the best ones and say how well they fit
opensubmit source             add a free key for Adzuna or USAJOBS, which cover more kinds of work
opensubmit alerts             the LinkedIn job alerts to turn on for your search
opensubmit add <links>        queue job links, as many as you like. Also takes a file: a list of links or a saved LinkedIn alert email
opensubmit batch              what was applied to, and what is waiting for you
opensubmit batch run          apply to the best matches with a model on this computer

By itself, every day:
opensubmit schedule 8:00      find jobs and apply at this time, while your computer is on
                              --days weekdays  --with claude  --minutes 30   ("schedule off" stops it)
opensubmit run                do one such run now
opensubmit summary            what the last run did
opensubmit finish             go through the applications that are waiting for you`;

const run = async () => {
  if (cmd === 'mcp') {
    // When the AI app closes, close Chrome too. Windows never tells us to stop, so watch for the pipe ending.
    process.stdin.once('end', () => (process.listenerCount('SIGTERM') ? process.emit('SIGTERM') : process.exit(0)));
    await useChrome(); return (await import('./server.js')).serve({ jobId: option('job'), search: args.includes('--search') });
  }
  if (cmd === 'setup' || cmd === 'init') {
    const { setup } = await import('./setup.js');
    const ok = process.stdin.isTTY ? await person((ask) => setup(say, ask)) : await setup(say);
    process.exitCode = ok ? 0 : 1; return;
  }
  if (cmd === 'update') return say(`Updated to ${(await import('./setup.js')).update()}. Restart your AI to use it.`);
  const store = await import('./store.js');
  if (cmd === 'auto-submit') {
    if (arg === 'off') { store.saveConfig({ auto_submit: false }); return say('Auto-submit is off. You press Submit.'); }
    if (arg !== 'on') return say(`Auto-submit is ${store.loadConfig().auto_submit ? 'on' : 'off'}. Use "auto-submit on" or "auto-submit off".`);
    // Only a person can switch this on, so an AI running commands for them can't.
    if (!process.stdin.isTTY) { process.exitCode = 1; return say('Only you can switch auto-submit on. Run this yourself in a terminal.'); }
    const { askAutoSubmit } = await import('./setup.js');
    return person((ask) => askAutoSubmit(say, ask));
  }
  if (['auto-login', 'accounts', 'sign-out', 'mail'].includes(cmd)) return (await import('./accounts-cli.js')).accountsCommand(cmd, arg, args[1], say);
  if (cmd === 'tracker') return (await import('./tracker/server.js')).trackerCommand(say);
  if (cmd === 'results') return (await import('./results.js')).resultsCommand(say, args);
  if (cmd === 'log') {
    const all = store.listApplications();
    if (!all.length) say('No applications yet.');
    for (const r of all) say(`${r.started.slice(0, 10)}  ${r.status.padEnd(10)} ${r.job}\n            ${r.dir}`);
    const bad = store.checkLog(); if (bad.length) say(`\nWorth a second look:\n- ${bad.join('\n- ')}`);
    return;
  }
  if (cmd === 'profile') {
    const p = store.loadProfile();
    if (!p) return say('No profile yet. Ask your AI to "set up my OpenSubmit profile from my resume".');
    const { checkProfile, describeProfile } = await import('./profile.js');
    say(describeProfile(p));
    const r = await checkProfile(p);
    if (r.problems.length) say(`\nNeeds fixing:\n- ${r.problems.join('\n- ')}`);
    if (r.not_in_resume.length) say(`\nNot found in your resume, so check these:\n- ${r.not_in_resume.join('\n- ')}`);
    return;
  }
  if (cmd === 'facts') {
    const f = await import('./facts.js'); const a = await import('./answers.js');
    if (option('forget')) return say([f.forgetFact(option('forget')), a.forgetAnswer(option('forget'))].some(Boolean) ? 'Forgotten.' : 'There is no such question.');
    const all = [...f.facts(), ...a.reused()]; const left = a.toCheck().length;
    if (left) say(`${left} answers your AI worked out are waiting for you to check. They are not used again until you do: opensubmit tracker\n`);
    return say(all.length ? all.map((x) => `${x.question}\n  ${x.answer}`).join('\n') : 'Nothing yet. When a job needs something your resume does not say, OpenSubmit asks once and keeps the answer here.');
  }
  if (cmd === 'answers') {
    if (!process.stdin.isTTY) { process.exitCode = 1; return say('Only you can answer these. Run this yourself in a terminal.'); }
    const { askStanding } = await import('./setup.js');
    return say(await person((ask) => askStanding(say, ask)) ? '\nSaved.' : 'This version cannot save these yet. Run "opensubmit update".');
  }
  if (cmd === 'resumes') return (await import('./tailor/cli.js')).resumesCommand(args, say);
  if (cmd === 'tailoring') return (await import('./tailor/cli.js')).tailoringCommand(args, say, person);
  if (cmd === 'fill' && arg) {
    await useChrome();
    const h = new (await import('./harness.js')).Harness();
    say(await h.open(arg)); say(await h.autofill()); say('Chrome stays open. Press Ctrl+C when you are done.');
    return new Promise(() => {});
  }
  if (cmd === 'apply' && arg) {
    if (!process.stdin.isTTY) throw new Error('"apply" asks you questions, so run it yourself in a terminal.');
    await useChrome();
    const { applyLocally } = await import('./local.js');
    return person((ask) => applyLocally(arg, { say, ask, model: option('model'), url: option('url') }));
  }
  if (['search', 'find', 'jobs', 'judge', 'source', 'alerts', 'add', 'batch'].includes(cmd)) {
    const { jobsCli } = await import('./jobs/cli.js');
    if (['search', 'source', 'add'].includes(cmd) && process.stdin.isTTY) return person((ask) => jobsCli(cmd, args, say, ask));
    if (cmd !== 'batch' || args[0] !== 'run') return jobsCli(cmd, args, say);
    if (!process.stdin.isTTY) throw new Error('"batch run" asks you questions, so run it yourself in a terminal.');
    await useChrome();
    return person((ask) => jobsCli(cmd, args, say, ask));
  }
  if (cmd === 'schedule') return (await import('./schedule/cli.js')).scheduleCommand(args, say, person);
  if (cmd === 'summary') return (await import('./schedule/cli.js')).summaryCommand(say);
  if (cmd === 'run') { await useChrome(); await (await import('./schedule/cli.js')).runCommand(args, say); return process.exit(); } // a slow board may still hold a connection open
  if (cmd === 'finish') {
    if (!process.stdin.isTTY) throw new Error('"finish" asks you questions, so run it yourself in a terminal.');
    await useChrome();
    const { finish } = await import('./schedule/finish.js');
    return person((ask) => finish({ say, ask }));
  }
  say(HELP);
};
run().catch((e) => { console.error(e.message.split('\n')[0]); process.exit(1); });
