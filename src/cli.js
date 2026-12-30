#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { Harness } from './harness.js';
import { home, loadProfile, saveProfile, PROFILE_EXAMPLE, saveConfig, loadConfig, listApplications, checkLog } from './store.js';

const [cmd, arg] = process.argv.slice(2);
const say = (x) => console.log(typeof x === 'string' ? x : JSON.stringify(x, null, 2));

if (cmd === 'mcp') { const { serve } = await import('./server.js'); await serve(); }
else if (cmd === 'init') {
  if (loadProfile()) say(`You already have a profile: ${path.join(home(), 'profile.json')}`);
  else { saveProfile(PROFILE_EXAMPLE); say(`Made ${path.join(home(), 'profile.json')}. Fill it in, or ask your AI to fill it from your resume.`); }
} else if (cmd === 'auto-submit') {
  if (arg !== 'on' && arg !== 'off') say(`Auto-submit is ${loadConfig().auto_submit ? 'on' : 'off'}. Use "opensubmit auto-submit on" or "off".`);
  else { saveConfig({ auto_submit: arg === 'on' }); say(arg === 'on' ? 'Auto-submit is on. It still stops if anything is blank, wrong or needs you.' : 'Auto-submit is off. You press Submit.'); }
} else if (['auto-login', 'accounts', 'sign-out'].includes(cmd)) {
  await (await import('./accounts-cli.js')).accountsCommand(cmd, arg, process.argv[4], say);
} else if (cmd === 'log') {
  const all = listApplications();
  if (!all.length) say('No applications yet.');
  for (const r of all) say(`${r.started.slice(0, 10)}  ${r.status.padEnd(10)} ${r.job}\n            ${r.dir}`);
  const bad = checkLog(); if (bad.length) say(`\nWorth a second look:\n- ${bad.join('\n- ')}`);
} else if (cmd === 'fill' && arg) {
  const h = new Harness(); say(await h.open(arg)); say(await h.autofill()); say('Chrome stays open. Press Ctrl+C when you are done.'); await new Promise(() => {});
} else say(`opensubmit init               make your profile
opensubmit mcp                start it for your AI (Claude Code, Codex, ...)
opensubmit fill <job link>    fill the basics with no AI at all
opensubmit log                what you applied to, and what looks off
opensubmit auto-login on      make Workday accounts and sign in by itself
opensubmit accounts           which accounts it has (save, show or forget one with its job link)
opensubmit sign-out           delete the saved Chrome logins
opensubmit auto-submit on     let it press Submit when everything checks out`);
