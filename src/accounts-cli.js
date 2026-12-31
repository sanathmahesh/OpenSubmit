// The account commands. Anything that shows or takes a password only works for a person at a real terminal,
// because an AI runs commands without one.
import fs from 'node:fs';
import path from 'node:path';
import { person } from './ask.js';
import { Accounts, accountSite, keychain } from './accounts.js';
import { Mailbox } from './mail.js';
import { home, loadConfig, saveConfig, loadProfile } from './store.js';

const atTerminal = () => process.stdin.isTTY && process.stdout.isTTY;

export async function askAutoLogin(say, question) {
  const before = loadConfig().auto_login; // an earlier yes was for Workday only, so a no here leaves that as it is
  say(`\nMany companies want an account before you can apply. OpenSubmit can make it and sign in for you, on Workday and other job sites:
- It uses the email in your profile and a different random password for each site. If a site needs them, it adds your name and phone number.
- Passwords stay in this computer's keychain. They are never shown to your AI or written to the log.
- It accepts the site's ordinary account terms for you. News and marketing boxes stay unticked, and unusual terms come to you.
- It only makes accounts on the job's own site or a hiring system the company uses. It never touches your Google, LinkedIn or Microsoft account.
- CAPTCHAs still come to you. So do emailed links and codes, unless you connect an inbox with "mail connect".`);
  const on = /^y(es)?$/i.test((await question(before ? 'It is on for Workday now. Use it on every job site? Type yes or no: ' : 'Switch on automatic sign-in? Type yes or no: ')).trim());
  if (!on && before) return say('Automatic sign-in stays as it was. "auto-login off" stops it.');
  saveConfig({ auto_login: on, auto_login_sites: on ? 'all' : null });
  say(on ? '✓ Automatic sign-in is on. "auto-login off" stops it.' : 'Automatic sign-in is off. "auto-login on" starts it.');
}

async function mailCommand(arg, say) {
  const box = new Mailbox(keychain);
  if (arg === 'off') { try { await box.off(); } catch { return say('Turned off, but the app password could not be removed from your keychain. You can also delete it at https://myaccount.google.com/apppasswords'); } return say('Mail is off and its password is gone from your keychain. Delete the app password too: https://myaccount.google.com/apppasswords'); }
  if (arg !== 'connect') return say(box.address() ? `Reading codes from ${box.address()}. "mail off" stops it.` : 'No inbox connected. "mail connect" adds one, so emailed codes and links don\'t stop a run.');
  if (!atTerminal()) { process.exitCode = 1; return say('Run this yourself in a terminal. It takes a password, so it does not run for an AI.'); }
  return person((ask) => askEmailCodes(say, ask));
}

export async function askEmailCodes(say, ask) {
  say(`\nHow should OpenSubmit handle emailed codes?
Some companies email a code or a link to check your address before you can sign in.
  1. Read them from a separate Gmail I use for applications (recommended)
  2. Read them from my normal Gmail (this gives access to the whole mailbox)
  3. I'll enter them myself`);
  const a = (await ask('Type 1, 2 or 3 (Enter means 3): ')).trim();
  saveConfig({ asked_email_codes: true });
  if (a === '1' || a === '2') return connectMail(say, ask, { main: a === '2' });
  say('You enter codes yourself. "mail connect" changes that.');
  return false;
}

// Returns true once an inbox is connected.
export async function connectMail(say, ask, { main = false, box = new Mailbox(keychain) } = {}) {
  const no = (why) => { say(`${why} Nothing changed, so you enter codes yourself.`); return false; };
  say(`
${main ? 'Your normal Gmail: the password below gives access to the WHOLE mailbox, not just the codes. Google has no smaller one.' : 'A separate Gmail: make one only for job applications, so your own mail stays out of this.'}
- OpenSubmit opens the inbox read-only, only while a sign-in is waiting for an email.
- It looks only for a new email from the site you are signing in to, and uses the code or link only there.
- Your AI and the log never see any mail. The password stays in this computer's keychain.
- New accounts on job sites will use this address.
${main ? '' : '\nMake the address, if you don\'t have one: https://accounts.google.com/signup'}
Turn on 2-Step Verification for it: https://myaccount.google.com/signinoptions/twosv
Then make an app password: https://myaccount.google.com/apppasswords
Work, school and Advanced Protection accounts can't make one.
`);
  const address = (await ask(`${main ? 'Your Gmail address' : 'The separate Gmail address'} (Enter to stop): `)).trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) return no(address ? 'That is not an email address.' : 'Stopped.');
  const password = (await ask.hidden('App password (16 letters, it will not show): ')).replace(/\s/g, '');
  if (!/^[a-z]{16}$/i.test(password)) return no('That is not an app password. Your normal Google password doesn\'t belong here.');
  const r = await box.add(address, password);
  if (!r.ok) return no(r.why);
  if (!main && r.count > 500 && !/^y(es)?$/i.test((await ask(`This inbox has ${r.count} emails, so it looks like a normal one, and OpenSubmit would have access to all of it. Connect it? Type yes or no: `)).trim())) return no('Stopped.');
  try { await box.keep(address, password); } catch { return no('Your computer has no keychain OpenSubmit can use.'); }
  say(`✓ OpenSubmit reads emailed codes from ${address}. "mail off" stops it.`);
  return true;
}

export async function accountsCommand(cmd, arg, link, say) {
  if (cmd === 'auto-login') {
    if (arg !== 'on' && arg !== 'off') return say(`Automatic sign-in is ${loadConfig().auto_login ? 'on' : 'off'}. Use "opensubmit auto-login on" or "off".`);
    if (arg === 'off') { saveConfig({ auto_login: false }); return say('Automatic sign-in is off. You sign in yourself in the Chrome window.'); }
    // Only a person can switch this on, because it also accepts account terms for them.
    if (!atTerminal()) { process.exitCode = 1; return say('Only you can switch automatic sign-in on. Run this yourself in a terminal.'); }
    return person((ask) => askAutoLogin(say, ask));
  }
  if (cmd === 'mail') return mailCommand(arg, say);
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
  if (!['save', 'show', 'forget'].includes(arg) || !site) return say('Use "opensubmit accounts save|show|forget <link to the site>".');
  if (!atTerminal()) return say('Run this yourself in a terminal. It handles a password, so it does not run for an AI.');
  const none = 'Your computer has no keychain OpenSubmit can use, so nothing was changed. On Linux it needs GNOME Keyring or KWallet.';
  if (arg === 'forget') { try { await acc.forget(site); } catch { return say(none); } return say(`Forgot the login for ${site}.`); }
  if (arg === 'show') return say((await acc.vault.get(site)) || `No password saved for ${site}.`);
  const [email, password] = await person(async (ask) => [(await ask(`Email for ${site} [${loadProfile()?.email || ''}]: `)).trim() || loadProfile()?.email, await ask.hidden('Password (it will not show): ')]);
  if (!email || !password) return say('Nothing saved.');
  try { await acc.save(site, email, password, 'active'); } catch { return say(none); }
  return say(`Saved in your computer's keychain for ${site}.`);
}
