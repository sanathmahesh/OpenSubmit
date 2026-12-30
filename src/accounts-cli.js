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

export async function accountsCommand(cmd, arg, link, say) {
  if (cmd === 'auto-login') {
    if (arg !== 'on' && arg !== 'off') return say(`Automatic sign-in is ${loadConfig().auto_login ? 'on' : 'off'}. Use "opensubmit auto-login on" or "off".`);
    saveConfig({ auto_login: arg === 'on' });
    return say(arg === 'on'
      ? 'Automatic sign-in is on, for Workday. OpenSubmit makes an account with your profile email when a company needs one, with its own random password kept in your computer\'s keychain. This also means it ticks the box that accepts Workday\'s account terms for you. CAPTCHAs, email links and one-time codes still come to you.'
      : 'Automatic sign-in is off. You sign in yourself in the Chrome window.');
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
