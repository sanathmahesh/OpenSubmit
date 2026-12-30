// Makes and signs in to Workday accounts by itself. The rules here:
// - every company gets its own long random password, kept in the computer's own keychain and nowhere else
// - a password is typed only on the exact Workday site it was made for, over https, in the page itself and never in a frame
// - nothing here returns, logs or throws a password. The AI only hears "signed in" or why not.
import crypto from 'node:crypto';
import { loadConfig, loadProfile, loadAccounts, saveAccounts } from './store.js';
import { findSignIn } from './signin.js';
import { Mailbox, confirmCode, confirmLink } from './mail.js';

const SERVICE = 'OpenSubmit';

// macOS Keychain, Windows Credential Manager, or the Secret Service on Linux.
// If there isn't one, nothing is saved in a file instead: the person signs in by hand.
export const keychain = {
  async entry(site) { const { Entry } = await import('@napi-rs/keyring'); return new Entry(SERVICE, site, { linux: { store: 'secret-service' } }); }, // Linux's other store forgets everything on a restart
  async get(site) { try { return (await this.entry(site)).getPassword() || null; } catch { return null; } },
  async set(site, password) { (await this.entry(site)).setPassword(password); },
  async remove(site) { (await this.entry(site)).deletePassword(); },
};

// Which account a page belongs to, or null if passwords are never typed there.
// Companies on myworkdaysite.com share one address, so the company's name in the path counts too.
export function accountSite(link) {
  let u;
  try { u = new URL(link); } catch { return null; }
  if (u.protocol !== 'https:' || u.port || u.username || u.password) return null;
  const host = u.hostname.toLowerCase();
  if (/^[a-z0-9_-]+\.([a-z0-9-]+\.)?myworkdayjobs\.com$/.test(host)) return host;
  if (/^([a-z0-9-]+\.)?myworkdaysite\.com$/.test(host)) {
    const m = u.pathname.match(/^\/(?:[a-z]{2}-[a-z]{2}\/)?recruiting\/([a-z0-9_-]+)(\/|$)/i);
    return m ? `${host}/${m[1].toLowerCase()}` : null;
  }
  return null;
}

export function makePassword(length = 24) {
  const sets = ['ABCDEFGHJKLMNPQRSTUVWXYZ', 'abcdefghijkmnpqrstuvwxyz', '23456789', '!@#$%*-_+?'];
  const one = (s) => s[crypto.randomInt(s.length)];
  const out = [...sets.map(one), ...Array.from({ length: length - sets.length }, () => one(sets.join('')))];
  for (let i = out.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [out[i], out[j]] = [out[j], out[i]]; }
  return out.join('');
}

export class Accounts {
  constructor(vault = keychain, mail = new Mailbox(vault)) { this.vault = vault; this.mail = mail; }
  list() { return loadAccounts(); }
  note(site, more) { const all = loadAccounts(); all[site] = { ...all[site], ...more }; saveAccounts(all); }
  async save(site, email, password, status) {
    await this.vault.set(site, password);
    if ((await this.vault.get(site)) !== password) throw new Error('the keychain did not keep the password');
    this.note(site, { email, status, saved: new Date().toISOString() });
  }
  async forget(site) { await this.vault.remove(site); const all = loadAccounts(); delete all[site]; saveAccounts(all); }

  // Returns { done: true } once past the sign-in, { why } when the person has to take over,
  // or { again: true } when an emailed link was opened, so the job has to be opened once more.
  async signIn(page) {
    const site = accountSite(page.url());
    if (!site) return { why: 'OpenSubmit only signs in by itself on Workday' };
    if (!loadConfig().auto_login) return { why: 'automatic sign-in is off. The user can turn it on with "opensubmit auto-login on"' };
    if (/pw:|\*/.test(process.env.DEBUG || '')) return { why: 'debug logging is on, and it would print the password' };
    const known = loadAccounts()[site];
    if (known?.status === 'failed') return { why: `the saved login for ${site} was refused before, so it was not tried again. The user can fix it with "opensubmit accounts save <job link>"` };
    const email = known?.email || this.mail.address() || loadConfig().login_email || loadProfile()?.email;
    if (!email) return { why: 'the profile has no email address yet' };
    let password = known ? await this.vault.get(site) : null;
    if (known && !password) return { why: `the password for ${site} is no longer in this computer's keychain` };

    const did = { in: false, up: false, code: false };
    let since = Date.now();
    for (let i = 0; i < 8; i++) {
      const s = await this.look(page);
      if (!s) { if (password) this.note(site, { status: 'active' }); return { done: true }; }
      if (!s.main || accountSite(page.url()) !== site) return { why: 'the sign-in moved to a different site' };
      if (s.captcha) return { why: 'there is a CAPTCHA' };
      if (s.step === 'code') {
        const no = (more) => ({ why: `the site wants a one-time code${more ? `, and ${more}` : ''}` });
        if (did.code) return no('the emailed one did not work');
        did.code = true;
        const m = await this.mail.wait({ email, since, read: (mail) => confirmCode(mail, site) });
        if (!m.got) return no(m.why);
        const typed = await this.typeCode(page, site, m.got);
        if (typed !== true) return no(typed);
        await this.change(page, s); continue;
      }
      if (s.step === 'verify_email') return this.openLink(page, site, email, did.up || did.in ? since : since - 9e5, 'the site emailed a link the user has to open first');
      if (s.step === 'choose' || s.step === 'other') {
        if (!(await this.click(page, 'SignInWithEmailButton'))) return { why: 'the sign-in page has no email option' };
        await this.change(page, s); continue;
      }
      // An account that was only half made may not exist, so making it again comes after signing in fails.
      const signUp = !known && !did.up ? true : known?.status === 'pending' && did.in && !did.up;
      if (s.step !== (signUp ? 'sign_up' : 'sign_in')) {
        if (!(await this.click(page, signUp ? 'createAccountLink' : 'signInLink'))) return { why: signUp ? 'the site has no way to make an account here' : 'the site has no sign-in link here' };
        await this.change(page, s); continue;
      }
      if (did[signUp ? 'up' : 'in']) return this.refused(site, s.problem); // each one is tried once, so an account never gets locked
      if (signUp && !password) {
        password = makePassword();
        // Saved before it is used, so an account can never exist with a password nobody has.
        try { await this.save(site, email, password, 'pending'); } catch { return { why: 'this computer has no keychain OpenSubmit can use, so it will not make a password' }; }
      }
      did[signUp ? 'up' : 'in'] = true;
      since = Date.now();
      const sent = await this.send(page, site, signUp, email, password);
      if (sent !== true) return { why: sent };
      const after = await this.change(page, s);
      if (!after) continue;
      if (after.problem === 'unverified') return this.openLink(page, site, email, since - 9e5, 'the site wants the user to verify their email first');
      if (signUp && after.problem === 'exists') return this.refused(site, 'exists');
      if (after.step === s.step && !(known?.status === 'pending' && !signUp && after.problem === 'rejected')) return this.refused(site, after.problem);
    }
    return { why: 'the sign-in kept going in circles' };
  }
  async openLink(page, site, email, since, why) {
    const m = await this.mail.wait({ email, since, read: (mail) => confirmLink(mail, site, accountSite) });
    if (!m.got) return { why: `${why}${m.why ? ` (${m.why})` : ''}`, pending: true };
    // The link is a key to the account, so an error that quotes it is dropped.
    try { await page.goto(m.got, { waitUntil: 'domcontentloaded' }); await page.waitForTimeout(3000); } catch { return { why: 'the emailed link would not open', pending: true }; }
    return { again: true };
  }
  // Types a code only on a page that asks for nothing else, so the button next to it can't be the one that sends an application.
  async typeCode(page, site, code) {
    try {
      const h = await page.evaluateHandle(() => {
        const shown = (el) => { const r = el.getBoundingClientRect(); return r.width > 4 && r.height > 4 && getComputedStyle(el).visibility !== 'hidden'; };
        const boxes = [...document.querySelectorAll('input:not([type=hidden]):not([type=submit]):not([type=button]), textarea, select')].filter(shown);
        const digits = boxes.every((b) => b.maxLength === 1);
        if (!boxes.length || (boxes.length > 1 && !digits)) return null;
        const buttons = [...document.querySelectorAll('button')].filter((b) => shown(b) && /^(verify|submit|continue|confirm|next|sign in)( code)?$/i.test(b.innerText.trim()));
        return buttons.length === 1 ? { box: boxes[0], n: digits ? boxes.length : 0, button: buttons[0].parentElement.querySelector(':scope > [data-automation-id="click_filter"]') || buttons[0] } : null;
      });
      const box = (await h.getProperty('box').catch(() => null))?.asElement(); const button = box && (await h.getProperty('button')).asElement();
      if (!box) return 'the page is not laid out in a way OpenSubmit knows';
      const n = await (await h.getProperty('n')).jsonValue();
      if (n && n !== code.length) return 'the emailed one has a different length';
      if (accountSite(page.url()) !== site) return 'the page moved to a different site';
      if (n) { await box.click({ timeout: 10000 }); await page.keyboard.type(code); } else await box.fill(code, { timeout: 10000 });
      if (await button.isVisible().catch(() => false)) await button.click({ timeout: 10000 }).catch(() => {}); // some pages go on by themselves after the last digit
      return true;
    } catch { return 'the page changed while it was being filled'; }
  }
  refused(site, problem) {
    if (problem === 'exists') { this.note(site, { status: 'failed' }); return { why: `there is already an account on ${site} with this email, made outside OpenSubmit. The user can sign in themselves, or save its password with "opensubmit accounts save <job link>"` }; }
    if (problem === 'locked') { this.note(site, { status: 'failed' }); return { why: 'the site says the account is locked' }; }
    if (problem === 'rejected') { this.note(site, { status: 'failed' }); return { why: 'the site did not accept the email and password' }; }
    return { why: 'the site did not move on after the sign-in was sent' };
  }

  async look(page) { for (let i = 0; ; i++) { try { return await findSignIn(page); } catch (e) { if (i > 8) throw new Error('the page kept reloading'); await page.waitForTimeout(400); } } }
  // Waits until the page is a different step, shows an error, or is past the sign-in.
  async change(page, before) {
    let s;
    for (let i = 0; i < 100; i++) {
      await page.waitForTimeout(250);
      s = await this.look(page);
      if (!s) { await page.waitForTimeout(1000); s = await this.look(page); if (!s) return null; } // blank for a moment is not the same as signed in
      if (s.step !== before.step || s.captcha || (s.problem && i > 2)) return s;
    }
    return s;
  }
  async box(page, id) { for (const el of await page.$$(`[data-automation-id="${id}"]`)) if (await el.isVisible()) return el; return null; }
  // Workday puts a clear button on top of the real one, and that is what a person's click lands on.
  async click(page, id) {
    const b = await this.box(page, id);
    if (!b) return false;
    const over = (await b.evaluateHandle((el) => el.parentElement.querySelector(':scope > [data-automation-id="click_filter"]'))).asElement();
    try { await (over || b).click({ timeout: 10000 }); return true; } catch { return false; }
  }
  async send(page, site, signUp, email, password) {
    try {
      const form = await this.box(page, 'signInContent');
      if (!form) return 'this sign-in page is not laid out like Workday\'s';
      // These point at boxes in this exact page. If it moves to another address, they stop working instead of following it.
      const e = await this.box(page, 'email'); const p = await this.box(page, 'password');
      const again = signUp ? await this.box(page, 'verifyPassword') : null;
      if (!e || !p || (signUp && !again)) return 'the sign-in page is missing a box OpenSubmit expects';
      if ((await p.getAttribute('type')) !== 'password' || (again && (await again.getAttribute('type')) !== 'password')) return 'the password box is not hidden, so nothing was typed in it';
      const stays = await p.evaluate((el) => !el.form?.getAttribute('action') || new URL(el.form.action).origin === location.origin);
      if (!stays) return 'the form sends the password to a different site';
      if (signUp) {
        const terms = await this.box(page, 'createAccountCheckbox');
        const boxes = await form.$$('input[type="checkbox"]');
        if (boxes.length > (terms ? 1 : 0)) return 'the sign-up page has a checkbox the user should read';
        if (terms && !(await terms.isChecked())) await terms.check({ timeout: 10000 }); // the user agreed to this when they turned automatic sign-in on
      }
      await e.fill(email, { timeout: 10000 });
      if (accountSite(page.url()) !== site) return 'the page moved to a different site';
      await p.fill(password, { timeout: 10000 });
      if (again) await again.fill(password, { timeout: 10000 });
      if (accountSite(page.url()) !== site) return 'the page moved to a different site';
      return (await this.click(page, signUp ? 'createAccountSubmitButton' : 'signInSubmitButton')) || 'the button could not be pressed';
    } catch { return 'the sign-in page changed while it was being filled'; } // the original error is dropped on purpose: it can quote what was typed
  }
}
