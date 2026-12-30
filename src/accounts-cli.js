// The account commands. Anything that shows or takes a password only works for a person at a real terminal,
// because an AI runs commands without one.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { Accounts, accountSite } from './accounts.js';
import { home, loadConfig, saveConfig, loadProfile } from './store.js';

const person = () => process.stdin.isTTY && process.stdout.isTTY;
const ask = (q, hide) => new Promise((done) => {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  if (hide) { rl._writeToOutput = (s) => { if (s.includes(q)) process.stdout.write(q); }; }
  rl.question(q, (a) => { rl.close(); if (hide) process.stdout.write('\n'); done(a); });
});

export async function askAutoLogin(say, question) {
  say(`\nMany companies want a Workday account before you can apply. OpenSubmit can make it and sign in for you:
- It uses the email in your profile and a different random password for each company.
- Passwords stay in this computer's keychain. They are never shown to your AI or written to the log.
- It ticks the box that accepts Workday's account terms for you.
- CAPTCHAs, emailed links and one-time codes still come to you.`);
  const on = /^y(es)?$/i.test((await question('Switch on automatic sign-in? Type yes or no: ')).trim());
  saveConfig({ auto_login: on });
  say(on ? '✓ Automatic sign-in is on. "auto-login off" stops it.' : 'Automatic sign-in is off. "auto-login on" starts it.');
}

export async function accountsCommand(cmd, arg, link, say) {
  if (cmd === 'auto-login') {
    if (arg !== 'on' && arg !== 'off') return say(`Automatic sign-in is ${loadConfig().auto_login ? 'on' : 'off'}. Use "opensubmit auto-login on" or "off".`);
    if (arg === 'off') { saveConfig({ auto_login: false }); return say('Automatic sign-in is off. You sign in yourself in the Chrome window.'); }
    // Only a person can switch this on, because it also accepts Workday's account terms for them.
    if (!person()) { process.exitCode = 1; return say('Only you can switch automatic sign-in on. Run this yourself in a terminal.'); }
    return askAutoLogin(say, (q) => ask(q));
  }
  if (cmd === 'sign-out') {
    const dir = path.join(home(), 'browser');
    fs.rmSync(dir, { recursive: true, force: true });
    return say('Signed out everywhere: the saved Chrome logins are deleted. Passwords in your keychain are still there.');
  }
  const acc = new Accounts();
  if (!arg) {
    const all = Object.entries(acc.list());
    return say(all.length ? all.map(([s, a]) => `${s}  ${a.email}  ${a.status}`).join('\n') : 'No accounts yet.');
  }
  const site = accountSite(link || '');
  if (!['save', 'show', 'forget'].includes(arg) || !site) return say('Use "opensubmit accounts save|show|forget <Workday job link>".');
  if (!person()) return say('Run this yourself in a terminal. It handles a password, so it does not run for an AI.');
  const none = 'Your computer has no keychain OpenSubmit can use, so nothing was changed. On Linux it needs GNOME Keyring or KWallet.';
  if (arg === 'forget') { try { await acc.forget(site); } catch { return say(none); } return say(`Forgot the login for ${site}.`); }
  if (arg === 'show') return say((await acc.vault.get(site)) || `No password saved for ${site}.`);
  const email = (await ask(`Email for ${site} [${loadProfile()?.email || ''}]: `)).trim() || loadProfile()?.email;
  const password = await ask('Password (it will not show): ', true);
  if (!email || !password) return say('Nothing saved.');
  try { await acc.save(site, email, password, 'active'); } catch { return say(none); }
  return say(`Saved in your computer's keychain for ${site}.`);
}
