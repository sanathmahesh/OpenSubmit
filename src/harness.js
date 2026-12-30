// The hands. The AI decides what to say; this does the clicking, typing and double-checking.
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { scanPage, openLists, openOptions, emptySpot, tagPersonal, declineCookies } from './scan.js';
import { adaptPage, embeddedForm, fillList, fillYesNo, waitForUpload, isLocation, locationOf, datePart } from './sites/index.js';
import { needsPerson, isPersonal, norm, PERSONAL_SOURCE } from './rules.js';
import { checkLink, cleanUrl, signInWarning, lockBrowserFolder, launchOptions } from './safety.js';
import { findSignIn } from './signin.js';
import { Accounts } from './accounts.js';
import { loadProfile, loadConfig, savedAnswer, rememberAnswer, AppLog, alreadySubmitted, maybeSubmitted } from './store.js';

const same = (a, b) => norm(a) === norm(b);
const words = (s) => new Set(norm(s).split(' ').filter(Boolean));
const closest = (want, options, n = 12) => {
  const w = words(want);
  return [...options].map((o) => ({ o, s: [...words(o)].filter((x) => w.has(x)).length })).sort((a, b) => b.s - a.s).filter((x, i) => x.s > 0 || i < 5).slice(0, n).map((x) => x.o);
};
// One clear match or nothing. Never "close enough".
const pick = (want, options) => {
  const exact = options.filter((o) => same(o, want));
  if (exact.length) return exact[0];
  // "No" may stand for "No, I do not ...". Nothing else is ever stretched: "United States" is not "United States Minor Outlying Islands".
  if (!/^(yes|no)$/i.test(String(want).trim())) return null;
  const starts = options.filter((o) => new RegExp(`^\\s*${String(want).trim()}\\s*[,.:;(\u2013\u2014-]`, 'i').test(o));
  return starts.length === 1 ? starts[0] : null;
};
const squash = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
// Sites re-format phone numbers, so only the digits count there. Everything else must match to the letter: 3.5 is not 35.
const sameText = (page, want) => {
  if (squash(page) === squash(want)) return true;
  const phone = /^[\d\s()+.-]{7,}$/; const d = (s) => String(s).replace(/\D/g, '');
  return phone.test(want) && phone.test(page) && d(want).length >= 7 && d(page) === d(want) && !/^\d+\.\d+$/.test(want);
};
// Some sites show the file name in capitals.
const sameFile = (page, file) => page.toLowerCase().includes(path.basename(String(file)).toLowerCase());
const SUBMIT = /^submit( application)?$/i;
const YES = /^(yes|true|on|1)$/i;

// Does the box now say what was meant? Lists are compared with the exact choice that was clicked.
const shouldSay = (w) => { const v = w.picked ?? w.value; return Array.isArray(v) ? v.join('; ') : String(v); };
const matches = (f, w) => {
  const want = shouldSay(w);
  if (w.type === 'file') return sameFile(f.value, w.value);
  if (w.type === 'checkbox') return Boolean(f.value) === YES.test(want);
  if (w.type === 'date') return f.value === want.split(/[/-]/).map((p, i) => p.padStart((f.format.split('/')[i] || '').length, '0')).join('/');
  if (w.type === 'text' || w.type === 'long_text') return sameText(f.value, want);
  const set = (s) => s.split('; ').map(norm).sort().join('|');
  return set(f.value) === set(want);
};

export class Harness {
  constructor({ vault } = {}) { this.accounts = new Accounts(vault); this.personWait = process.env.OPENSUBMIT_HEADLESS === '1' ? 0 : 45000; this.who = {}; this.wanted = {}; this.confirmed = new Set(); this.trouble = {}; this.secret = new Set(); }

  async browser() {
    if (this.page && !this.page.isClosed()) return this.page;
    const opts = { ...launchOptions(), headless: process.env.OPENSUBMIT_HEADLESS === '1', viewport: process.env.OPENSUBMIT_HEADLESS === '1' ? { width: 1280, height: 900 } : null };
    if (process.env.OPENSUBMIT_CHROME) opts.executablePath = process.env.OPENSUBMIT_CHROME; else opts.channel = 'chrome';
    this.ctx = await chromium.launchPersistentContext(lockBrowserFolder(), opts);
    this.page = this.ctx.pages()[0] || (await this.ctx.newPage());
    return this.page;
  }
  async close() { await this.ctx?.close(); this.ctx = this.page = null; }

  async scan(arg = {}) {
    const g = await findSignIn(this.page);
    if (g) { // the page reader never runs here, so nothing typed on a sign-in page is ever read
      if (arg.mark !== undefined || arg.markButton) return null;
      return { url: this.page.url(), title: g.title, heading: g.heading, step: '', kind: g.over || 'login', signin: g, fields: [], buttons: [], errors: [] };
    }
    await this.page.evaluate(adaptPage);
    if (arg.mark !== undefined || arg.markButton) this.token = (this.token || 0) + 1;
    const s = await this.page.evaluate(scanPage, { ...arg, token: this.token });
    if (s) for (const f of s.fields) { f.step = s.step; if (f.value && isPersonal(f)) f.value.split('; ').forEach((v) => { if (v.length > 3) this.secret.add(v); }); }
    return s;
  }
  at(name) { return this.page.locator(`[data-opensubmit="${this.token}-${name}"]`).first(); }
  async settle(before) {
    for (let i = 0; i < 120; i++) { // real Workday pages can take a while
      await this.page.waitForTimeout(250);
      const s = await this.scan().catch(() => null);
      if (s && s.kind !== 'unknown' && (!before || s.kind !== before.kind || s.step !== before.step || s.url !== before.url || s.errors.length)) return this.still();
    }
    return this.scan();
  }
  // The page moved on. Now wait until its questions stop changing and nothing says "Loading", up to 15 seconds.
  async still() {
    let last = ''; let calm = 0; let s;
    for (let i = 0; i < 50; i++) {
      await this.page.waitForTimeout(300);
      s = await this.scan().catch(() => null);
      const now = s && JSON.stringify([s.kind, s.step, s.fields.map((f) => f.id)]);
      calm = s && now === last && !s.loading ? calm + 1 : 0;
      if (calm >= 2) return s;
      last = now;
    }
    return s || this.scan();
  }
  async press(text, section) {
    if (/submit/i.test(text)) throw new Error('press() never clicks a Submit button');
    if ((await this.scan({ markButton: { text, section } })) === null) return false;
    await this.at('button').click();
    return true;
  }

  async open(link) {
    const ok = checkLink(link);
    if (!ok.url) return { state: 'unsafe_link', message: `Not opened: ${ok.why}. Tell the user and ask them for the right link.`, questions: [] };
    const url = cleanUrl(ok.url);
    const done = alreadySubmitted(url);
    if (done) return { state: 'already_applied', message: `You already submitted this one. The record is in ${done.dir}` };
    const maybe = maybeSubmitted(url);
    if (maybe) return { state: 'maybe_applied', message: `Submit was pressed on this one before, but no confirmation was seen. Ask the user to check their email or the company's site. The record is in ${maybe.dir}` };
    await this.browser();
    this.who = {}; this.wanted = {}; this.confirmed = new Set(); this.trouble = {}; this.secret = new Set(); this.log = null;
    this.url = ok.url; this.signInWhy = null;
    try { await this.page.goto(ok.url, { waitUntil: 'domcontentloaded' }); } catch (e) { throw new Error(`could not open ${new URL(url).host} (${(e.message.match(/net::\w+|Timeout/) || ['no answer'])[0]})`); }
    const landed = checkLink(this.page.url());
    if (!landed.url) { await this.page.goto('about:blank'); return { state: 'unsafe_link', message: `The link led somewhere else, so it was closed: ${landed.why}. Tell the user.`, questions: [] }; }
    let s = await this.settle();
    const inner = await this.page.evaluate(embeddedForm);
    if (inner && checkLink(inner).url && s.kind !== 'closed') { await this.page.goto(inner, { waitUntil: 'load' }); s = await this.settle(); }
    this.job = s.heading || s.title;
    s = await this.reach(s);
    if (!['closed', 'already_applied'].includes(s.kind)) this.log = new AppLog(url, this.job);
    return this.view(s);
  }
  // From the job page to the form. Also used after the person signs in, because some sites send them back to the start.
  async reach(s) {
    if (await this.page.evaluate(declineCookies)) await this.page.waitForTimeout(500);
    s = await this.reachForm(s);
    if (s.kind === 'login') s = await this.passSignIn(s);
    return s;
  }
  async passSignIn(s) {
    const r = await this.accounts.signIn(this.page);
    if (!r.done) { this.signInWhy = r.why; return this.scan(); }
    this.signInWhy = null; this.log?.event('signed in');
    return this.backToJob(await this.landed());
  }
  // After a sign-in the page is often one that settle() doesn't know, so this wait is short.
  async landed() {
    let s;
    for (let i = 0; i < 20; i++) { s = await this.scan().catch(() => null); if (s && s.kind !== 'unknown') break; await this.page.waitForTimeout(300); }
    return s || this.scan();
  }
  // Some sites drop people on their account page after a sign-in, so go back to the job once.
  async backToJob(s) {
    if (['form', 'job', 'apply_choice', 'review', 'captcha', 'closed', 'already_applied', 'login'].includes(s.kind) || !this.url) return this.reachForm(s);
    await this.page.goto(this.url, { waitUntil: 'domcontentloaded' });
    return this.reachForm(await this.settle());
  }
  async reachForm(s) {
    if (s.kind === 'job') { await this.press('^(apply|apply now|apply for this job)$'); s = await this.settle(s); }
    if (s.kind === 'apply_choice') { await this.press('^apply manually$'); s = await this.settle(s); }
    return s;
  }
  // The person is signing in. Watch for them to finish, for a while, so nobody has to say "done".
  async waitForPerson(s) {
    const until = Date.now() + this.personWait;
    while (s.kind === 'login' && Date.now() < until) {
      await this.page.waitForTimeout(1000);
      s = await this.scan().catch(() => s);
      if (s.kind !== 'login') { await this.page.waitForTimeout(1500); s = await this.landed(); }
    }
    return s;
  }
  signInHelp(s) {
    const what = { sign_up: 'make an account', code: 'type the one-time code', verify_email: 'open the link the site emailed them' }[s.signin?.step] || 'sign in';
    const warn = s.signin && signInWarning(s.url, this.url);
    return `${this.signInWhy ? `OpenSubmit could not sign in by itself: ${this.signInWhy}. ` : ''}Ask the user to ${what} in the open Chrome window, on ${s.signin?.site || 'the company site'}.${warn ? ` Tell the user this warning first: ${warn}` : ''} Then call get_questions, which waits for them and carries on. Never ask for their password or a code.`;
  }

  // What the AI sees: the questions, nothing else.
  view(s) {
    const says = {
      closed: 'This job is closed. Tell the user and stop.',
      already_applied: 'The site says the user already applied for this job. Tell them and stop.',
      captcha: 'There is a CAPTCHA. Ask the user to do it in the open Chrome window, then call get_questions again.',
      review: 'Last page. Everything filled is listed. Ask the user to check it in the Chrome window.',
      submitted: 'The application went through.',
      unknown: 'No form found yet. Ask the user to look at the Chrome window.',
    };
    return {
      state: s.kind, job: this.job, page: s.step || undefined, message: s.kind === 'login' ? this.signInHelp(s) : says[s.kind],
      ...(s.signin && signInWarning(s.url, this.url) ? { warning: signInWarning(s.url, this.url) } : {}),
      questions: s.fields.map((f) => ({
        id: f.id, type: f.type,
        ...(f.required ? { required: true } : {}),
        ...(f.value ? { value: isPersonal(f) ? '[answered]' : f.value.length > 80 ? `${f.value.slice(0, 80)}...` : f.value } : {}),
        ...(f.options ? { options: f.options } : {}), ...(f.format ? { format: f.format } : {}),
        ...(needsPerson(f) ? { ask_user: true } : {}),
        ...(!f.value && savedAnswer(f) !== undefined ? { answer_used_before: savedAnswer(f) } : {}),
      })),
      ...(s.errors.length ? { errors_on_page: s.errors } : {}),
    };
  }
  async questions() {
    await this.browser();
    let s = await this.scan();
    if (s.kind === 'login' && this.signInWhy) { // it already tried, so this one is the person's
      s = await this.waitForPerson(s);
      if (s.kind === 'login') return this.view(s);
      this.signInWhy = null;
      return this.view(await this.backToJob(s));
    }
    return this.view(await this.reach(s));
  }

  async closeLists() {
    for (let i = 0; i < 4 && (await this.page.evaluate(openLists)); i++) {
      const p = await this.page.evaluate(emptySpot);
      await this.page.mouse.click(p.x, p.y);
      await this.page.waitForTimeout(150);
    }
    if (await this.page.evaluate(openLists)) throw new Error('a dropdown would not close');
  }
  async read(id) { return (await this.scan()).fields.find((f) => f.id === id); }
  async waitOptions() {
    for (let i = 0; i < 20; i++) { const o = await this.page.evaluate(openOptions); if (o.length) return o; await this.page.waitForTimeout(100); }
    return [];
  }

  async fillOne(f, value) {
    const at = (m) => this.at(m);
    await this.closeLists();
    if ((await this.scan({ mark: f.id })) === null) return { ok: false, why: 'question not on this page' };

    if (f.type === 'list') return fillList(this, f, value, pick);
    if (f.yesno) return fillYesNo(this, f, value);
    let picked;
    if (f.type === 'text' || f.type === 'long_text') { await at('field').fill(String(value)); await at('field').blur(); }
    else if (f.type === 'select') {
      const o = pick(value, f.options);
      if (!o) return { ok: false, why: 'not one of the options', options: closest(value, f.options) };
      await at('field').selectOption({ index: await at('field').evaluate((el, t) => [...el.options].findIndex((x) => x.text.replace(/\s+/g, ' ').replace(/\s*\*\s*$/, '').trim() === t), o) });
      picked = o;
    } else if (f.type === 'file') {
      if (!fs.existsSync(value)) return { ok: false, why: `file not found: ${value}` };
      if (sameFile(f.value, value)) return { ok: true };
      if (f.value) return { ok: false, why: `there is already a file here: ${f.value}` };
      await at('field').setInputFiles(value);
      // Wait for the upload, or a slow one looks like a failure and the resume goes up twice.
      for (let i = 0; i < 60; i++) { await this.page.waitForTimeout(300); if (sameFile((await this.read(f.id))?.value || '', value)) break; }
      await waitForUpload(this);
    } else if (f.type === 'date') {
      const parts = String(value).split(/[/-]/); const want = f.format.split('/');
      if (parts.length !== want.length || parts.some((p, i) => !/^\d+$/.test(p) || p.length > want[i].length)) return { ok: false, why: `write the date as ${f.format}` };
      for (let i = 0; i < want.length; i++) { await at(`part-${i}`).focus(); await this.page.keyboard.type(parts[i].padStart(want[i].length, '0')); }
    } else if (f.type === 'choice' || f.type === 'choices' || f.type === 'checkbox') {
      const list = f.type === 'checkbox' ? [] : (Array.isArray(value) ? value : [value]);
      const targets = f.type === 'checkbox' ? ['field'] : list.map((v) => f.options.indexOf(pick(v, f.options))).map((i) => (i < 0 ? null : `opt-${i}`));
      if (targets.includes(null)) return { ok: false, why: 'not one of the options', options: f.options };
      const on = f.type === 'checkbox' ? YES.test(String(value)) : true;
      if (f.type === 'choices') { for (let i = 0; i < f.options.length; i++) if (!targets.includes(`opt-${i}`)) await at(`opt-${i}`).setChecked(false, { force: true }); }
      if (list.length) picked = targets.map((t) => f.options[Number(t.slice(4))]);
      for (const t of targets) await at(t).setChecked(on, { force: true });
    } else if (f.type === 'dropdown') {
      await at('field').click();
      const options = await this.waitOptions();
      const o = pick(value, options);
      if (!o) { await this.closeLists(); return { ok: false, why: 'not one of the options', options: closest(value, options.filter((x) => !/^select one$/i.test(x)), 20) }; }
      await this.page.locator(`[data-opensubmit-option="${options.indexOf(o)}"]`).first().click();
      picked = o;
    } else if (f.type === 'search') return this.fillSearch(f, value, at);
    return { ok: true, picked };
  }

  // Search boxes are where Workday goes wrong: they pick things by themselves and stay open.
  // A list of answers (such as skills) goes in one at a time. The ones with no exact match are left out and reported.
  async fillSearch(f, value, at) {
    const now = async () => ((await this.read(f.id))?.value || '').split('; ').filter(Boolean);
    const undo = async (keep) => {
      for (let i = 0; i < 30 && (await now()).length > keep; i++) {
        await this.scan({ mark: f.id });
        if (await at('remove').count()) await at('remove').click();
        else { await this.openSearch(at); await at('field').fill(''); await this.page.keyboard.press('Backspace'); }
        await this.page.waitForTimeout(250);
      }
      await this.closeLists();
    };
    await undo(0);
    const picked = []; const missed = [];
    for (const v of Array.isArray(value) ? value : [value]) {
      const r = await this.searchOne(f, String(v), at, now, undo, picked.length);
      if (r.ok) picked.push(r.picked); else missed.push({ value: String(v), ...r });
      await this.closeLists();
    }
    if (!missed.length) return { ok: true, picked };
    const { ok, value: _, ...first } = missed[0];
    if (!Array.isArray(value)) return { ok, ...first };
    return { ok: picked.length > 0, picked, left_out: missed.map((m) => ({ value: m.value, why: m.why, options: m.options })), ...(picked.length ? {} : first) };
  }
  async openSearch(at) {
    const b = await at('field').boundingBox();
    if (b && b.width > 4 && b.height > 4) await at('field').click(); else { await at('box').click(); await at('field').focus(); }
  }
  async searchOne(f, value, at, now, undo, had) {
    const steps = value.split(' > ');
    await this.scan({ mark: f.id }); await this.openSearch(at);
    let options = [];
    for (let i = 0; i < steps.length; i++) {
      if (i === steps.length - 1) {
        if (steps.length === 1) { await this.page.keyboard.type(steps[i]); await this.page.keyboard.press('Enter'); await this.page.waitForTimeout(700); }
        const list = await now();
        if (list.length > had) {
          const got = list.at(-1);
          if (same(got, steps[i])) return { ok: true, picked: got };
          await undo(had);
          return { ok: false, why: `the site picked "${got}" by itself, so I removed it`, options: [got] };
        }
      }
      options = await this.waitOptions();
      let o = pick(steps[i], options);
      // Slow sites show the old list for a moment after a search.
      for (let t = 0; !o && t < 6; t++) { await this.page.waitForTimeout(250); options = await this.page.evaluate(openOptions); o = pick(steps[i], options); }
      if (!o) {
        await this.scan({ mark: f.id }); await at('field').fill('', { force: true }); await this.closeLists();
        if ((await now()).length > had) await undo(had);
        return { ok: false, why: 'not on this site\'s list', options: closest(steps[i], options), ...(steps.length === 1 ? { tip: 'If the right choice is inside a group, write it as "Group > Choice". If nothing fits, leave it blank.' } : {}) };
      }
      await this.page.locator(`[data-opensubmit-option="${options.indexOf(o)}"]`).first().click();
      await this.page.waitForTimeout(400);
    }
    return { ok: true, picked: options.find((o) => same(o, steps.at(-1))) || steps.at(-1) };
  }

  // Fill many answers, then read the whole page again and compare. A wrong box is never reported as fine.
  // Boxes that came out wrong get one more try, because pages re-draw themselves while you type.
  async fill(answers, opts = {}) {
    await this.browser();
    if ((await this.scan()).kind === 'login') return { filled: [], ask_user: [], problems: [{ why: 'This is a sign-in page, so nothing was filled. Call get_questions.' }], still_needed: [] };
    const out = await this.fillAndCheck(answers, opts);
    const again = out.problems.filter((x) => x.wanted !== undefined);
    if (!again.length) return out;
    await this.page.waitForTimeout(400);
    const redo = await this.fillAndCheck(Object.fromEntries(again.map((x) => [x.id, this.wanted[x.id].value])), { ...opts, by: undefined, retry: true });
    return { ...redo, filled: [...new Set([...out.filled, ...redo.filled.filter((i) => i in answers)])], ask_user: out.ask_user, problems: [...out.problems.filter((x) => x.wanted === undefined), ...redo.problems] };
  }
  async fillAndCheck(answers, { by = 'your AI', confirmed = [], retry = false } = {}) {
    await this.browser();
    const s = await this.scan();
    const out = { filled: [], ask_user: [], problems: [] };
    for (const [id, value] of Object.entries(answers)) {
      const f = s.fields.find((x) => x.id === id);
      if (!f) { out.problems.push({ id, why: 'no question with this id on the page' }); continue; }
      if (value === '' || value == null) {
        // Leaving an optional box blank on purpose settles it, so it no longer holds up Submit.
        if (!f.value && !f.required && this.trouble[id]) { delete this.trouble[id]; delete this.wanted[id]; this.log?.event('left blank on purpose', id); }
        continue;
      }
      if (needsPerson(f) && !confirmed.includes(id) && !(retry && this.confirmed.has(id))) { out.ask_user.push(id); continue; }
      let r;
      try { r = await this.fillOne(f, value); } catch (e) { r = { ok: false, why: e.message.split('\n')[0] }; }
      if (!r.ok) { this.trouble[id] = r.why; out.problems.push({ id, ...r, ok: undefined, ...(f.required ? {} : { optional: 'if nothing fits, answer it with "" to leave it blank' }) }); continue; }
      if (r.left_out) out.problems.push({ id, why: 'some answers have no exact match on this site\'s list, so they were left out', left_out: r.left_out });
      this.wanted[id] = { value, type: f.type, picked: r.picked }; if (!retry) this.who[id] = confirmed.includes(id) ? 'you' : by;
      if (confirmed.includes(id)) this.confirmed.add(id);
    }
    await this.closeLists();
    const after = await this.scan();
    for (const [id, w] of Object.entries(this.wanted)) {
      const f = after.fields.find((x) => x.id === id);
      if (!f) { if (id in answers) { this.trouble[id] = 'gone'; out.problems.push({ id, why: 'the question disappeared after filling, so it could not be checked' }); } continue; }
      const last = shouldSay(w);
      const good = matches(f, w);
      if (good) { delete this.trouble[id]; if (id in answers) { out.filled.push(id); if (this.who[id] === 'your AI') rememberAnswer(f, w.value); } } else {
        this.trouble[id] = 'does not match'; out.problems.push({ id, why: 'the box does not say what we typed', wanted: last, page_says: f.value || '(blank)' });
      }
    }
    out.still_needed = after.fields.filter((f) => f.required && !f.value).map((f) => f.id);
    return out;
  }

  // No AI needed for this part: it is the same on every application.
  async autofill() {
    const p = loadProfile();
    if (!p) return { problems: [{ why: 'No profile yet. Run "opensubmit init" or call save_profile.' }] };
    await this.browser();
    let s = await this.scan();
    const rows = async (re, count) => {
      const secs = () => [...new Set(s.fields.map((f) => f.section).filter((x) => re.test(x)))];
      const parent = s.buttons.find((b) => /^add( another)?$/i.test(b.text) && re.test(b.section))?.section;
      while (secs().length < count && parent) {
        const n = secs().length;
        if (!(await this.press('^add( another)?$', parent))) break;
        for (let i = 0; i < 20; i++) { await this.page.waitForTimeout(150); s = await this.scan(); if (secs().length > n) break; }
        if (secs().length === n) break;
      }
      return secs();
    };
    const work = (p.work || []).filter((w) => w.company); const edu = (p.education || []).filter((e) => e.school);
    const ws = await rows(/^(work )?experience|employment/i, work.length);
    const es = await rows(/^education/i, edu.length);

    const a = {};
    const set = (f, v) => { if (v && !f.value) a[f.id] = v; };
    const contact = [
      [/^(legal )?first name|^given name/i, p.first_name], [/^(legal )?last name|^family name|^surname/i, p.last_name], [/^(full |legal |full legal )?name$/i, `${p.first_name} ${p.last_name}`.trim()],
      [/^e-?mail/i, p.email], [/^(mobile |cell )?phone( number)?$/i, p.phone], [/^(street )?address( line 1)?$/i, p.address], [/^city/i, p.city],
      [/^(state|province)\b/i, p.state], [/^country( code| ?\/ ?(region|territory))?$/i, p.country], [/^(zip|postal)/i, p.zip], [/linkedin/i, p.linkedin], [/github/i, p.github], [/^(website|portfolio|personal site)/i, p.website],
    ];
    const jobMap = [[/title/i, 'title'], [/^(company|employer)/i, 'company'], [/^location/i, 'location'], [/^from|^start/i, 'from'], [/^to\b|^end/i, 'to'], [/description/i, 'description']];
    const eduMap = [[/school|university|institution/i, 'school'], [/^degree/i, 'degree'], [/field of study|major|discipline/i, 'field'], [/gpa|overall result/i, 'gpa'], [/^from|^start/i, 'from'], [/^to\b|^end/i, 'to']];
    // A row that already holds another job or school is left alone, so two of them never get mixed.
    const taken = new Set(s.fields.filter((f) => {
      const wi = ws.indexOf(f.section); const ei = es.indexOf(f.section);
      return f.value && ((wi >= 0 && /^(company|employer)/i.test(f.label) && !same(f.value, work[wi]?.company)) || (ei >= 0 && /school|university|institution/i.test(f.label) && !same(f.value, edu[ei]?.school)));
    }).map((f) => f.section));
    for (const f of s.fields) {
      const wi = ws.indexOf(f.section); const ei = es.indexOf(f.section);
      const row = wi >= 0 ? [work[wi], jobMap] : ei >= 0 ? [edu[ei], eduMap] : null;
      if (row) {
        const [data, map] = row; if (!data || taken.has(f.section)) continue;
        if (/currently work|^current role/i.test(f.label)) { if (data.current) set(f, 'yes'); continue; }
        const m = map.find(([re]) => re.test(f.label)); if (!m || (m[1] === 'to' && data.current)) continue;
        let v = data[m[1]]; if (f.type === 'date' && f.format === 'YYYY' && v) v = String(v).slice(-4);
        v = datePart(f.label, v);
        if (!/YYYY/.test(v || '')) set(f, v);
      } else if (f.type === 'file' && /resume|\bcv\b|^upload$/i.test(`${f.section} ${f.label}`) && !/cover letter|transcript/i.test(f.label)) set(f, p.resume);
      else if (isLocation(f.label)) set(f, locationOf(p));
      else if (!/referenc|emergency|manager|supervisor|relative|spouse|dependent/i.test(f.section)) { const m = contact.find(([re]) => re.test(f.label)); if (m) set(f, m[1]); }
    }
    return this.fill(a, { by: 'your profile' });
  }

  async next() {
    const s = await this.scan();
    if (s.kind !== 'form') return this.view(s);
    this.keep(s);
    if (!(await this.press('^(next|continue|save and continue)$'))) {
      // Greenhouse, Lever and Ashby are one page, so the record and the picture are made here.
      if (!s.errors.length && !Object.keys(this.trouble).length && !s.fields.some((f) => f.required && !f.value)) this.log?.status('ready');
      await this.shot('before-submit.png');
      return { ...this.view(s), state: 'last_page', message: 'There is no Next button, so this is the last page. Ask the user to check it, and don\'t press Submit.' };
    }
    this.wanted = {};
    const n = await this.settle(s);
    if (n.step === s.step && n.url === s.url && n.errors.length) return { ...this.view(n), message: 'The site did not accept this page. Fix these first.' };
    if (n.kind === 'review') { this.log?.status('ready'); await this.shot('before-submit.png'); }
    return this.view(n);
  }
  // Saves the page to the log. If a box no longer says what we typed, the person changed it, so the log says so.
  keep(s) {
    const who = { ...this.who };
    for (const f of s.fields) if (this.wanted[f.id] && !matches(f, this.wanted[f.id])) delete who[f.id];
    this.log?.page(s.step, s.fields, who);
  }
  // Answers about gender, race, disability and so on are blacked out. If that can't be done, there is no picture.
  async shot(name) {
    if (!this.log) return;
    try {
      if (await findSignIn(this.page)) { this.log.event('no picture saved', 'sign-in page'); return; }
      const mask = [];
      for (const fr of this.page.frames()) {
        await fr.evaluate(tagPersonal, { source: PERSONAL_SOURCE, values: [...this.secret] });
        mask.push(fr.locator('[data-opensubmit-private]'));
      }
      await this.page.screenshot({ path: path.join(this.log.dir, name), fullPage: true, mask, maskColor: '#000000' });
    } catch (e) { this.log.event('no picture saved', e.message.split('\n')[0]); }
  }

  // Everything that has to be true before Submit. Returns the reasons to stop.
  async reasonsToStop(s) {
    const stop = [];
    if (!loadConfig().auto_submit) stop.push('auto-submit is off, so the user presses Submit');
    if (!this.log) stop.push('no job was opened with open_job');
    if (s.kind === 'captcha' || s.kind === 'login') stop.push(`the page needs the user (${s.kind})`);
    if (s.errors.length) stop.push(`the page shows errors: ${s.errors.join(', ')}`);
    const blank = s.fields.filter((f) => f.required && !f.value).map((f) => f.id);
    for (const [step, list] of Object.entries(this.log?.rec.pages || {})) if (step !== (s.step || 'form')) blank.push(...list.filter((f) => f.required && !f.answer).map((f) => `${step}: ${f.question}`));
    if (blank.length) stop.push(`required and blank: ${blank.join(', ')}`);
    if (Object.keys(this.trouble).length) stop.push(`could not fill correctly: ${Object.keys(this.trouble).join(', ')}`);
    const changed = s.fields.filter((f) => this.wanted[f.id] && !this.trouble[f.id] && !matches(f, this.wanted[f.id])).map((f) => f.id);
    if (changed.length) stop.push(`changed since it was filled: ${changed.join(', ')}`);
    if (this.log && alreadySubmitted(this.log.rec.url)) stop.push('already submitted');
    if (this.log && maybeSubmitted(this.log.rec.url)) stop.push('Submit was already pressed once, with no confirmation');
    if (!s.buttons.some((b) => SUBMIT.test(b.text))) stop.push('there is no Submit button here');
    return stop;
  }
  // Only ever works when the user has switched auto-submit on themselves, and only if nothing looks off.
  async submit() {
    await this.browser();
    const no = (why) => { this.log?.event('stopped before submit', why); return { state: 'not_submitted', why, message: 'Ask the user to check the Chrome window and press Submit themselves.' }; };
    let s = await this.scan();
    let stop = await this.reasonsToStop(s);
    if (stop.length) return no(stop);
    if (s.fields.length) this.keep(s);
    await this.shot('before-submit.png');
    s = await this.scan({ markButton: { text: SUBMIT.source } }); // look once more: the page may have moved while the picture was taken
    if (!s) return no(['there is no Submit button here']);
    stop = await this.reasonsToStop(s);
    if (stop.length) return no(stop);
    this.log.status('unclear'); // written first, so a crash can never lead to a second Submit
    await this.at('button').click();
    const n = await this.settle(s);
    await this.shot('after-submit.png');
    if (n.kind === 'submitted') { this.log.status('submitted'); return { state: 'submitted', record: this.log.dir }; }
    if (n.errors.length && n.buttons.some((b) => SUBMIT.test(b.text))) { this.log.status('refused'); return { ...this.view(n), state: 'refused', message: 'The site did not accept it. Show the user the errors.' }; }
    return { state: 'unclear', message: 'Submit was clicked but there was no confirmation. Ask the user to look. Do not try again.' };
  }
  async markSubmitted() {
    await this.browser();
    const s = await this.scan();
    if (s.kind !== 'submitted') return { state: s.kind, message: 'No confirmation page yet.' };
    await this.shot('after-submit.png'); this.log?.status('submitted');
    return { state: 'submitted', record: this.log?.dir };
  }
}
