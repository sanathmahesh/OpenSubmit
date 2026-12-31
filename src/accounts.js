// Makes accounts on job sites and signs in to them by itself. The rules here:
// - every company gets its own long random password, kept in the computer's own keychain and nowhere else
// - a password is typed only on the exact site it was made for, over https, in a box that hides it
// - accounts are made only on the job's own site or a hiring system it uses, never on Google, LinkedIn and the like
// - nothing here returns, logs or throws a password. The AI only hears "signed in" or why not.
import crypto from 'node:crypto';
import { loadConfig, loadProfile, loadAccounts, saveAccounts } from './store.js';
import { findSignIn, signInParts } from './signin.js';
import { checkLink, isPersonalLogin, mayHaveAccount, neverOpen } from './safety.js';
import { standingConsent } from './standing.js';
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

// Which account a page belongs to, or null if passwords are never typed there. It is the exact address, never a wider one.
// Some hiring systems put many companies on one address, so there the company's name counts too.
export function accountSite(link) {
  let u;
  try { u = new URL(link); } catch { return null; }
  if (u.protocol !== 'https:' || u.port || u.username || u.password) return null;
  const host = u.hostname.toLowerCase();
  const known = isWorkday(host);
  if (known && /(^|\.)myworkdaysite\.com$/.test(host)) {
    const m = u.pathname.match(/^\/(?:[a-z]{2}-[a-z]{2}\/)?recruiting\/([a-z0-9_-]+)(\/|$)/i);
    return m ? `${host}/${m[1].toLowerCase()}` : null;
  }
  if (known) return host;
  if (!checkLink(link).url || neverOpen(link) || isPersonalLogin(host)) return null;
  const company = shared(host)?.read(u)?.toLowerCase().replace(/[^a-z0-9_-]/g, '');
  return company ? `${host}/${company}` : host;
}
const isWorkday = (host) => /^[a-z0-9_-]+\.([a-z0-9-]+\.)?myworkdayjobs\.com$/.test(host) || /^([a-z0-9-]+\.)?myworkdaysite\.com$/.test(host);
// Hiring systems where many companies share one address, and where the company's name is in it.
const inQuery = (name) => ({ read: (u) => [...u.searchParams].find(([k]) => k.toLowerCase() === name)?.[1], write: (c) => `/?${name}=${c}` });
const inPath = { read: (u) => u.pathname.split('/').filter((x) => x && !/^[a-z]{2}([-_][a-z]{2})?$/i.test(x))[0], write: (c) => `/${c}` };
const SHARED = [[/(^|\.)(successfactors|sapsf)\.(com|eu)$/, inQuery('company')], [/(^|\.)brassring\.com$/, inQuery('partnerid')], [/(^|\.)adp\.com$/, inQuery('cid')], [/^recruiting\d*\.ultipro\.(com|ca)$/, inPath], [/(^|\.)dayforcehcm\.com$/, inPath],
  [/(^|\.)paycomonline\.net$/, inQuery('clientkey')], [/^jobs\.jobvite\.com$/, { ...inPath, read: (u) => inPath.read({ pathname: u.pathname.replace(/^\/careers\//, '/') }) }],
  [/^recruiting\.paylocity\.com$/, { read: (u) => u.pathname.match(/\/jobs\/all\/([\da-f-]{36})/i)?.[1], write: (c) => `/recruiting/jobs/All/${c}` }]];
const shared = (host) => SHARED.find(([re]) => re.test(host))?.[1];
// Still on the same account's site? Later pages may leave the company's name out of the address, but may never name another one.
const stillOn = (link, site) => { const now = accountSite(link); return now === site || (now !== null && !isWorkday(now.split('/')[0]) && now === site.split('/')[0]); };
// A link that names this account in a command.
const siteLink = (site) => { const [host, company] = site.split('/'); return `https://${host}${!company ? '' : isWorkday(host) ? `/recruiting/${company}` : shared(host).write(company)}`; };

// Boxes on a sign-up page: what to do with each. The person agreed to ordinary account terms when they turned this on.
// Offers of news and the like are left alone, and anything unusual that must be ticked is for the person.
export function tickBox({ text, needed, on }) {
  if (on) return 'leave';
  const plain = text.replace(/\*/g, '').replace(/^by (creating|making|registering)( for)?( an| my| your)? account,? /i, '').replace(/\b(user|account) (agreement|terms)\b/gi, '$2').trim();
  if (standingConsent({ type: 'checkbox', label: plain }, { terms: 'Yes' })) return 'tick'; // the same strict test as on applications
  return needed ? 'ask' : 'leave';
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
  // from: the addresses of the job, to tell its own sign-in from somebody else's.
  async signIn(page, from = [], hops = 0) {
    const first = await this.look(page);
    if (!first) return { done: true };
    const at = first.frame.url();
    let site = accountSite(at);
    // A shared address that doesn't say which company this is: the job's own link may.
    if (site && shared(site)) site = from.filter(Boolean).map(accountSite).find((x) => x?.startsWith(`${site}/`)) || site;
    if (site && shared(site)) return { why: `many companies share ${site}, and the address does not say which one this account is for` };
    const workday = Boolean(site) && isWorkday(new URL(at).hostname);
    if (!site || (!workday && !mayHaveAccount(at, from))) return { why: `this sign-in is on ${first.site}, which is not the job's own site or a hiring system OpenSubmit knows` };
    const cfg = loadConfig();
    if (!cfg.auto_login) return { why: 'automatic sign-in is off. The user can turn it on with "opensubmit auto-login on"' };
    if (!workday && cfg.auto_login_sites !== 'all') return { why: 'automatic sign-in was only agreed to for Workday. The user can turn it on for every job site with "opensubmit auto-login on"' };
    if (/pw:|\*/.test(process.env.DEBUG || '')) return { why: 'debug logging is on, and it would print the password' };
    const known = loadAccounts()[site];
    if (known?.status === 'failed') return { why: `the saved login for ${site} was refused before, so it was not tried again. The user can fix it with "opensubmit accounts save ${siteLink(site)}"` };
    const email = known?.email || this.mail.address() || cfg.login_email || loadProfile()?.email;
    if (!email) return { why: 'the profile has no email address yet' };
    let password = known ? await this.vault.get(site) : null;
    if (known && !password) return { why: `the password for ${site} is no longer in this computer's keychain` };

    const did = { in: false, up: false, code: false, email: false, link: false };
    let since = Date.now();
    for (let i = 0; i < 10; i++) {
      const s = await this.look(page);
      if (!s) { if (password) this.note(site, { status: 'active' }); return { done: true }; }
      const frame = s.frame;
      if (!stillOn(frame.url(), site)) {
        // Before anything was typed, a sign-in may still send people on to the hiring system's own page.
        if (!did.in && !did.up && !did.email && hops < 2) return this.signIn(page, from, hops + 1);
        return { why: 'the sign-in moved to a different site' };
      }
      if (workday && !s.main) return { why: 'the sign-in is inside a frame' };
      if (s.sealed) return { why: 'the sign-in is built in a way OpenSubmit can\'t fill' };
      const need = { site, email, frame, named: did.email };
      if (s.step === 'code') {
        const no = (more) => ({ why: `the site wants a one-time code${more ? `, and ${more}` : ''}` });
        if (s.captcha) return { why: 'there is a CAPTCHA' };
        if (s.byPhone) return no('it comes from a phone or an app');
        if (did.code) return no('the emailed one did not work');
        did.code = true;
        const m = await this.mail.wait({ email, since, read: (mail) => confirmCode(mail, site) });
        if (!m.got) return no(m.why);
        const typed = await this.typeCode(page, need, m.got);
        if (typed !== true) return no(typed);
        await this.change(page, s); continue;
      }
      if (s.step === 'verify_email') return this.openLink(page, site, email, did.up || did.in ? since : since - 9e5, 'the site emailed a link the user has to open first');
      // An account that was only half made may not exist, so making it again comes after signing in fails.
      const signUp = !known && !did.up ? true : known?.status === 'pending' && did.in && !did.up;
      const want = signUp ? 'up' : 'in';
      if (s.step === 'choose' || s.step === 'other') {
        if (s.captcha) return { why: 'there is a CAPTCHA' };
        const p = workday ? null : await signInParts(frame, want);
        if (!(workday ? await this.click(frame, 'SignInWithEmailButton') : (await this.press(p.byEmail)) || (await this.press(p.link)))) return { why: 'the sign-in page has no email option' };
        await this.change(page, s); continue;
      }
      if (s.emailOnly) { // the email first, the password on the next page
        if (did.email) return { why: 'the site did not move on after the email address' };
        const p = await signInParts(frame, 'email');
        // With no account yet, "create account" beats typing the email into the sign-in.
        if (signUp && !did.link) { did.link = true; if (await this.press((await signInParts(frame, 'up')).link)) { await this.change(page, s); continue; } }
        did.email = true;
        const sent = s.captcha ? 'there is a CAPTCHA' : await this.sendEmail(p, need);
        if (sent !== true) return { why: sent };
        since = Date.now();
        await this.change(page, s); continue;
      }
      if (!s.can[want]) {
        const went = workday ? await this.click(frame, signUp ? 'createAccountLink' : 'signInLink') : await this.press((await signInParts(frame, want)).link);
        if (!went) return { why: signUp ? `there is no way to make an account here. If the user already has one, "opensubmit accounts save ${siteLink(site)}" saves its password` : 'the site has no sign-in link here' };
        const next = await this.change(page, s);
        if (next && this.sign(next) === this.sign(s)) return { why: signUp ? 'the page to make an account did not open' : 'the page to sign in did not open' };
        continue;
      }
      if (did[want]) return this.refused(site, s.problem); // each one is tried once, so an account never gets locked
      const parts = workday ? null : await signInParts(frame, want);
      if (signUp && !password) {
        const length = parts?.max || 24;
        if (length < 10) return { why: `the site only takes passwords of ${length} characters or fewer, so the user should pick one` };
        password = makePassword(Math.min(24, length));
        // Saved before it is used, so an account can never exist with a password nobody has.
        try { await this.save(site, email, password, 'pending'); } catch { return { why: 'this computer has no keychain OpenSubmit can use, so it will not make a password' }; }
      }
      did[want] = true;
      since = Date.now();
      const sent = await (workday ? this.send(need, signUp, password, !s.captcha) : this.sendAny(parts, need, signUp, password, !s.captcha));
      if (sent !== true) return { why: sent };
      if (s.captcha) return { why: `there is a CAPTCHA. The boxes are filled in, so the user only has to do the CAPTCHA and press the button to ${signUp ? 'make the account' : 'sign in'}`, pending: true };
      const after = await this.change(page, s);
      if (!after) continue;
      if (after.captcha) return { why: 'a CAPTCHA came up after the sign-in was sent', pending: true };
      if (after.problem === 'unverified') return this.openLink(page, site, email, since - 9e5, 'the site wants the user to verify their email first');
      if (signUp && after.problem === 'exists') return this.refused(site, 'exists');
      if (signUp && !after.problem && after.can.in && !did.in) continue; // the account was made, and this page is also where to sign in
      if (this.sign(after) === this.sign(s) && !(known?.status === 'pending' && !signUp && after.problem === 'rejected')) return this.refused(site, after.problem);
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
  async typeCode(page, { site, frame }, code) {
    try {
      const h = await frame.evaluateHandle(() => {
        const shown = (el) => { const r = el.getBoundingClientRect(); return r.width > 4 && r.height > 4 && getComputedStyle(el).visibility !== 'hidden'; };
        const boxes = [...document.querySelectorAll('input:not([type=hidden]):not([type=submit]):not([type=button]), textarea, select')].filter(shown);
        const digits = boxes.every((b) => b.maxLength === 1);
        if (!boxes.length || (boxes.length > 1 && !digits)) return null;
        const buttons = [...document.querySelectorAll('button, input[type=submit]')].filter((b) => shown(b) && /^(verify|submit|continue|confirm|next|sign in|log in)( code)?$/i.test((b.innerText || b.value).trim()));
        return buttons.length === 1 ? { box: boxes[0], n: digits ? boxes.length : 0, button: buttons[0].parentElement.querySelector(':scope > [data-automation-id="click_filter"]') || buttons[0] } : null;
      });
      const box = (await h.getProperty('box').catch(() => null))?.asElement(); const button = box && (await h.getProperty('button')).asElement();
      if (!box) return 'the page is not laid out in a way OpenSubmit knows';
      const n = await (await h.getProperty('n')).jsonValue();
      if (n && n !== code.length) return 'the emailed one has a different length';
      if (!stillOn(frame.url(), site)) return 'the page moved to a different site';
      if (n) { await box.click({ timeout: 10000 }); await page.keyboard.type(code); } else await box.fill(code, { timeout: 10000 });
      if (await button.isVisible().catch(() => false)) await button.click({ timeout: 10000 }).catch(() => {}); // some pages go on by themselves after the last digit
      return true;
    } catch { return 'the page changed while it was being filled'; }
  }
  refused(site, problem) {
    if (problem === 'exists') { this.note(site, { status: 'failed' }); return { why: `there is already an account on ${site} with this email, made outside OpenSubmit. The user can sign in themselves, or save its password with "opensubmit accounts save ${siteLink(site)}"` }; }
    if (problem === 'locked') { this.note(site, { status: 'failed' }); return { why: 'the site says the account is locked' }; }
    if (problem === 'rejected') { this.note(site, { status: 'failed' }); return { why: 'the site did not accept the email and password' }; }
    return { why: 'the site did not move on after the sign-in was sent' };
  }

  async look(page) { for (let i = 0; ; i++) { try { return await findSignIn(page); } catch (e) { if (i > 8) throw new Error('the page kept reloading'); await page.waitForTimeout(400); } } }
  sign(s) { return JSON.stringify([s.step, s.emailOnly, s.can]); }
  // Waits until the page is a different step, shows an error, or is past the sign-in.
  async change(page, before) {
    let s; let fresh = 0;
    for (let i = 0; i < 100; i++) {
      await page.waitForTimeout(250);
      s = await this.look(page);
      if (!s) { await page.waitForTimeout(1000); s = await this.look(page); if (!s) return null; } // blank for a moment is not the same as signed in
      if (s.born !== before.born && ++fresh > 8) return s; // a new page that is just like the last one
      if (this.sign(s) !== this.sign(before) || (s.captcha && !before.captcha) || (s.problem && (s.problem !== before.problem || i > 20) && i > 2)) return s;
    }
    return s;
  }
  async box(frame, id) { for (const el of await frame.$$(`[data-automation-id="${id}"]`)) if (await el.isVisible()) return el; return null; }
  // Workday puts a clear button on top of the real one, and that is what a person's click lands on.
  async click(frame, id) {
    const b = await this.box(frame, id);
    if (!b) return false;
    const over = (await b.evaluateHandle((el) => el.parentElement.querySelector(':scope > [data-automation-id="click_filter"]'))).asElement();
    try { await (over || b).click({ timeout: 10000 }); return true; } catch { return false; }
  }
  async press(b) { if (!b) return false; try { await b.click({ timeout: 10000 }); return true; } catch { return false; } }
  // What has to be true of a password box before anything is typed in it.
  async safeBox(p) {
    if ((await p.getAttribute('type')) !== 'password') return 'the password box is not hidden, so nothing was typed in it';
    // A button can send the form somewhere else than the form says, so both are looked at.
    const stays = await p.evaluate((el) => [el.form?.getAttribute('action'), ...[...(el.form?.querySelectorAll('[formaction]') || [])].map((b) => b.getAttribute('formaction'))].every((a) => !a || new URL(a, location.href).origin === location.origin));
    return stays || 'the form sends the password to a different site';
  }
  async sendEmail(parts, { site, email, frame }) {
    try {
      if (parts.email.length !== 1 || !parts.button) return 'the sign-in page is missing a box or button OpenSubmit expects';
      if (!stillOn(frame.url(), site)) return 'the page moved to a different site';
      await parts.email[0].fill(email, { timeout: 10000 });
      return (await this.press(parts.button)) || 'the button could not be pressed';
    } catch { return 'the sign-in page changed while it was being filled'; }
  }
  // Any site other than Workday. Only the boxes an account needs are filled. If it wants more than that, the person decides.
  async sendAny(parts, { site, email, frame, named }, signUp, password, go) {
    try {
      const { pass, button } = parts;
      if (!pass.length || pass.length > 2 || (!signUp && pass.length > 1)) return 'the page has password boxes OpenSubmit does not expect';
      const names = [...parts.email, ...parts.user];
      if (!names.length && !named) return 'the page has no box for an email address';
      if (parts.big) return 'making the account is part of a longer form'; // its button could send an application
      if (!button) return 'the page has no button OpenSubmit is sure about';
      for (const p of pass) { const ok = await this.safeBox(p); if (ok !== true) return ok; }
      const me = loadProfile() || {};
      if (signUp) {
        const missing = [...parts.missing, ...(parts.first && !me.first_name ? ['first name'] : []), ...(parts.last && !me.last_name ? ['last name'] : []), ...(parts.phone && !me.phone ? ['phone'] : [])];
        if (missing.length) return `the sign-up page also asks for: ${missing.slice(0, 5).join(', ')}`;
        const todo = parts.ticks.map(tickBox);
        if (todo.includes('ask')) return 'the sign-up page has a checkbox the user should read';
        this.note(site, { agreed: parts.ticks.filter((_, i) => todo[i] === 'tick').map((t) => t.text) }); // so the person can look back at what was accepted
        for (let i = 0; i < todo.length; i++) if (todo[i] === 'tick') await (await parts.tick(i)).setChecked(true, { timeout: 10000, force: true });
        for (const [b, v] of [[parts.first, me.first_name], [parts.last, me.last_name], [parts.phone, me.phone]]) if (b) await b.fill(String(v), { timeout: 10000 });
      }
      // Signing in takes one name. Signing up may ask for the email twice, or for a user name as well.
      for (const b of signUp ? names : names.slice(0, 1)) await b.fill(email, { timeout: 10000 });
      for (const p of pass) {
        if (!stillOn(frame.url(), site)) return 'the page moved to a different site';
        await p.fill(password, { timeout: 10000 });
      }
      if (!stillOn(frame.url(), site)) return 'the page moved to a different site';
      if (!(await pass[0].evaluate((el, n) => el.value.length === n, password.length))) return 'the site cut the password short';
      if (!go) return true;
      for (const p of pass) { const ok = await this.safeBox(p); if (ok !== true) return ok; } // the page may have changed the form while it was filled
      return (await this.press(button)) || 'the button could not be pressed';
    } catch { return 'the sign-in page changed while it was being filled'; } // the original error is dropped on purpose: it can quote what was typed
  }
  async send({ site, email, frame: page }, signUp, password, go) {
    try {
      const form = await this.box(page, 'signInContent');
      if (!form) return 'this sign-in page is not laid out like Workday\'s';
      // These point at boxes in this exact page. If it moves to another address, they stop working instead of following it.
      const e = await this.box(page, 'email'); const p = await this.box(page, 'password');
      const again = signUp ? await this.box(page, 'verifyPassword') : null;
      if (!e || !p || (signUp && !again)) return 'the sign-in page is missing a box OpenSubmit expects';
      for (const x of [p, again]) if (x) { const ok = await this.safeBox(x); if (ok !== true) return ok; }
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
      if (!go) return true;
      for (const x of [p, again]) if (x) { const ok = await this.safeBox(x); if (ok !== true) return ok; }
      return (await this.click(page, signUp ? 'createAccountSubmitButton' : 'signInSubmitButton')) || 'the button could not be pressed';
    } catch { return 'the sign-in page changed while it was being filled'; } // the original error is dropped on purpose: it can quote what was typed
  }
}
