// The hands. The AI decides what to say; this does the clicking, typing and double-checking.
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { scanPage, openLists, openOptions, emptySpot, tagPersonal, declineCookies } from './scan.js';
import { adaptPage, embeddedForm, fillList, fillYesNo, waitForUpload, isLocation, pickPlace, toType, locationOf, datePart } from './sites/index.js';
import { standingAnswer, standingConsent } from './standing.js';
import { documentFor, startDocuments, readPosting, wrongDocument } from './tailor/documents.js';
import { needsPerson, isPersonal, norm, PERSONAL_SOURCE } from './rules.js';
import { checkLink, isJobSite, neverOpen, cleanUrl, signInWarning, lockBrowserFolder, launchOptions } from './safety.js';
import { findSignIn, SECRET } from './signin.js';
import { Accounts } from './accounts.js';
import { confirmedAnswer, rememberAnswer } from './answers.js';
import { Try } from './results.js';
import { home, isSecret, loadProfile, loadConfig, jobKey, AppLog, alreadySubmitted, maybeSubmitted } from './store.js';

// norm() drops signs, but "< 1 year" is not "> 1 year".
const key = (s) => (norm(s) ? `${norm(s)}|${String(s).replace(/[^<>\u2264\u2265]/g, '')}` : squash(s));
const same = (a, b) => key(a) === key(b);
const words = (s) => new Set(norm(s).split(' ').filter(Boolean));
// What to show the AI when nothing matches. A short list goes back whole. From a long one it gets only the near ones, and is told so.
// A word few choices have says more than one that many have: in "Penn State University" it is "Penn" that finds the school.
const MANY = 100; // a list longer than this is not read out to the AI: one had 3,301 universities
const ELSE = /^(other|none|not listed|not applicable|n\/a|my \w+ is not)\b|\bnot (on the list|listed)\b/i;
const closest = (want, all) => {
  const options = all.filter((x) => !/^select one$/i.test(x));
  if (options.length <= 20) return { options };
  const w = [...words([].concat(want).join(' '))]; const each = options.map((o) => ({ o, w: [...words(o)], s: 0 }));
  for (const x of w) {
    const has = each.filter((e) => e.w.some((y) => y === x || (x.length > 2 && y.startsWith(x))));
    for (const e of has) e.s += 1 / has.length;
  }
  const near = each.filter((x) => x.s > 0).sort((a, b) => b.s - a.s).slice(0, 12).map((x) => x.o);
  const rest = options.filter((o) => ELSE.test(o) && !near.includes(o)).slice(0, 3);
  return { options: [...near, ...rest], note: `${near.length ? `the closest of the ${options.length} choices shown` : `none of the ${options.length} choices shown is close`}. To look for another, send one telling word from its name` };
};
// One clear match or nothing. Never "close enough".
const pick = (want, options) => {
  const letter = options.filter((o) => squash(o) === squash(want));
  const exact = letter.length ? letter : options.filter((o) => same(o, want));
  if (exact.length) return exact.length === 1 ? exact[0] : null; // two that read the same: a person has to choose
  // "No" may stand for "No, I do not ...". Nothing else is ever stretched: "United States" is not "United States Minor Outlying Islands".
  if (!/^(yes|no)$/i.test(String(want).trim())) return null;
  const starts = options.filter((o) => new RegExp(`^\\s*${String(want).trim()}(\\s*[,.:;(\u2013\u2014]|\\s+-)`, 'i').test(o) && !/\b(but|however|except|unless|although|though|only|if|with|until|yet)\b/i.test(o));
  return starts.length === 1 ? starts[0] : null;
};
// Resumes say "linkedin.com/in/me", and Workday refuses that.
const fullLink = (v) => (!v || /^[a-z]+:\/\//i.test(v) || !/^[^\s/]+\.[a-z]{2,}(\/|$)/i.test(v) ? v : `https://${v.replace(/^linkedin\.com/i, 'www.linkedin.com')}`);
const squash = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
// Sites re-format phone numbers, so only the digits count there. Everything else must match to the letter: 3.5 is not 35.
const sameText = (page, want) => {
  if (squash(page) === squash(want)) return true;
  const phone = /^[\d\s()+.-]{7,}$/; const d = (s) => String(s).replace(/\D/g, '');
  return phone.test(want) && phone.test(page) && d(want).length >= 7 && d(page) === d(want) && !/^\d+\.\d+$/.test(want);
};
// Some sites show the file name in capitals.
const sameFile = (page, file) => page.toLowerCase().includes(path.basename(String(file)).toLowerCase());
// The AI says when a file was the person's choice, and a web page could talk it into saying so. So whatever it says,
// only documents and pictures go out, and nothing from a hidden folder, where keys and sign-ins live.
export const notADocument = (file) => {
  let real; try { real = fs.realpathSync(String(file)); } catch { return null; } // not there, which is said elsewhere
  const mine = path.relative(path.join(fs.realpathSync(home()), 'applications'), real);
  if (/\.(pdf|docx?|rtf|txt|odt|md|pages|pptx?|xlsx?|csv|png|jpe?g)$/i.test(real) && ((!mine.startsWith('..') && !path.isAbsolute(mine)) || !real.split(path.sep).some((x) => x.startsWith('.')))) return null;
  return 'OpenSubmit only uploads documents and pictures, and nothing from a hidden folder. If the user really wants this file, they can add it in the Chrome window';
};
// Ways to say "take me to the form". Never "apply with ..." or "easy apply", which can send something straight away.
export const APPLY = "^(apply|apply (now|here|online|today)|apply (for|to) (this |the )?(job|position|role|opening|vacancy|opportunity)( now| online)?|apply on (the )?(company|employer)('s)?( web)? ?site|start (my |your |an |the )?application|begin application|i.?m interested)$";
// Ways to say "next page". Anything that also talks about sending is left alone.
export const NEXT = '^(?!.*(\\bsubm|\\bsend|\\bfinish|\\bfinali|\\bcomplet|\\bconfirm|\\bplace|\\bapply|\\bpay))(next|continue|proceed|save (and|&) (next|continue|proceed)|(next|continue to|proceed to|go to)( the)?( next)? (step|page|section)|continue to [\\w ]{3,40}|next: [\\w ]{3,40}|weiter|nächster schritt|zum nächsten schritt|speichern und (weiter|fortfahren)|suivant|étape suivante|continuer|siguiente|siguiente paso|continuar|guardar y continuar|próximo|próxima|próxima etapa|seguinte|avanti|prosegui|continua|volgende|volgende stap|verder|nästa|fortsätt|næste|neste|fortsett|dalej|kontynuuj|次へ|次に進む|下一步|继续|다음)( ?[>\u2192\u203a\u00bb]+)?$';
const SUBMIT = /^submit( application)?$/i;
// Any wording that sends the application. Seeing one means this is the last page.
export const FINAL = /^(\w+ (and|&) )?(submit|send|finish|complete)( (and|&) \w+)?( (my|your|the|this))?( job)?( application)?( now)?$|^\w+ (and|&) apply$|^((jetzt|bewerbung|formular) )?(absenden|abschicken|senden|einreichen)$|^(envoyer|soumettre|valider)( (ma|la|votre) candidature)?$|^(enviar|finalizar)( (mi|la|a|minha) (solicitud|candidatura|inscripción))?$|^invia( (la )?candidatura)?$|^(verzenden|versturen|indienen)$|^(送信|提出|提交|提交申请|제출)$/i;
const BLOCKED = /^just a moment|^access denied|attention required.*cloudflare|verify (that )?you( are|'re) (a )?human|are you a robot|pardon our interruption|unusual traffic/i;
const stuck = (s) => s.kind === 'captcha' || s.kind === 'login';
// Lists about these can hold a word like "Gender Studies" and still be ordinary questions.
const PLAIN = /^(field of study|major|discipline|degree|school( or university)?|skills?|certifications?|languages?|country|state|province|city|location|how did you hear about (us|this (job|position|role)))\W*$/i;
const YES = /^(yes|true|on|1)$/i;

// Does the box now say what was meant? Lists are compared with the exact choice that was clicked.
const shouldSay = (w) => { const v = w.picked ?? w.value; return Array.isArray(v) ? v.join('; ') : String(v); };
const matches = (f, w) => {
  const want = shouldSay(w);
  if (w.type === 'file') return sameFile(f.value, w.value);
  if (w.type === 'checkbox') return Boolean(f.value) === YES.test(want);
  if (w.type === 'date') return f.value === want.split(/[/-]/).map((p, i) => p.padStart((f.format.split('/')[i] || '').length, '0')).join('/');
  if (w.type === 'text' || w.type === 'long_text') return sameText(f.value, want);
  const set = (s) => s.split('; ').map(key).sort().join('|');
  // Some lists show less than what was picked, such as "+1" for "United States +1". That counts if the box changed when it was picked.
  if (w.picked && !Array.isArray(w.picked) && /^(list|search|dropdown)$/.test(w.type) && f.value && f.value !== w.before) {
    const dial = (x) => squash(x).match(/\+\d[\d -]*$/)?.[0]; // the country may also be written in another language, with the same dialing code
    if (dial(w.picked) && dial(w.picked) === dial(f.value)) return true;
    if (` ${squash(w.picked)} `.includes(` ${squash(f.value)} `) && !/^(yes|no|not|and|or|the|a)$/i.test(f.value)) return true;
  }
  return set(f.value) === set(want);
};

// These three run inside the page.
// While boxes are being filled, nothing may send the form: not Enter, not a click that lands on the wrong thing.
const guardOn = (final) => {
  const re = new RegExp(final, 'i');
  window.__opensubmitGuard ||= (e) => {
    if (e.type === 'click') {
      // Inside a web component the window only hears that the component was clicked, so look at the whole path.
      const b = e.composedPath().find((x) => x.matches?.('button, input, a, [role="button"]'));
      if (!b) return;
      const sends = b.type === 'submit' && !b.matches('[aria-haspopup], [role="option"], [data-opensubmit]');
      if (!sends && !re.test((b.dataset.osLabel || b.innerText || (/^(submit|button)$/.test(b.type) && b.value) || '').trim())) return;
    }
    e.preventDefault(); e.stopImmediatePropagation();
  };
  for (const t of ['click', 'submit']) window.addEventListener(t, window.__opensubmitGuard, true);
};
const guardOff = () => { for (const t of ['click', 'submit']) window.removeEventListener(t, window.__opensubmitGuard, true); };
// Is this button, whatever it says, really the one that sends the application?
export const sendsIt = (el, { final, next }) => {
  const re = new RegExp(final, 'i'); const at = (n) => el.getAttribute(n) || '';
  if ([el.innerText, at('data-os-label'), at('aria-label'), at('title'), at('value')].some((x) => re.test((x || '').trim()))) return true;
  if (/submit.?app|final|finish/i.test(['id', 'name', 'formaction', 'data-automation-id', 'data-testid'].map(at).join(' '))) return true;
  if (!next) return false;
  const now = document.querySelector('[data-automation-id="progressBarActiveStep"], [aria-current="step"]');
  const n = (now?.innerText.match(/step (\d+) (?:of|\/) (\d+)/i)) || document.body.innerText.match(/step (\d+) (?:of|\/) (\d+)/i);
  if (n) return n[1] === n[2];
  const li = now?.closest('li');
  if (li && li.previousElementSibling && !li.nextElementSibling) return true;
  return /\b(click|press|select|hit)(ing)?\b[^.]{0,20}\b(next|continue)\b(?![^.]*review)[^.]{0,40}\b(submit|send)/i.test(document.body.innerText);
};

// Problems with the control itself, not with the answer.
const BY_HAND = /nothing for this|kept changing|disappeared|would not close|not on this page|Timeout|locator|element|intercept/i;
const LOOK = 'OpenSubmit does not know this page, so find the way yourself: call look_at_page, then page_action to click towards the application form. If you get stuck, ask the user to look at the Chrome window.';

export class Harness {
  constructor({ vault, mail } = {}) { this.accounts = new Accounts(vault, mail); this.personWait = process.env.OPENSUBMIT_HEADLESS === '1' ? 0 : 45000; this.busy = 0; this.turn = 0; this.parked = []; this.sent = []; this.reset(); }
  // lists: choices seen in an opened list that made the question the person's. started: something was already filled.
  reset() { this.who = {}; this.wanted = {}; this.confirmed = new Set(); this.trouble = {}; this.secret = new Set(); this.lists = {}; this.started = false; this.byHand = {}; this.opened = null; this.fresh = null; this.trail = []; this.popup = null; this.broke = new Set(); this.result = new Try(); this.kept = new Set(); this.watching = null; }

  async browser() {
    if (this.page && !this.page.isClosed()) return this.page;
    // Only the tab was closed. On a Mac, Chrome also keeps running after its last window is gone, and a second one can't start next to it.
    if (this.ctx) {
      try { this.page = await this.ctx.newPage(); return this.page; } catch { await this.ctx.close().catch(() => {}); this.ctx = null; }
    }
    const opts = { ...launchOptions(), headless: process.env.OPENSUBMIT_HEADLESS === '1', viewport: process.env.OPENSUBMIT_HEADLESS === '1' ? { width: 1280, height: 900 } : null };
    if (process.env.OPENSUBMIT_CHROME) opts.executablePath = process.env.OPENSUBMIT_CHROME; else opts.channel = 'chrome';
    this.ctx = await chromium.launchPersistentContext(lockBrowserFolder(), opts);
    this.ctx.setDefaultTimeout(10000); this.ctx.setDefaultNavigationTimeout(30000); // a stuck click should not hold up the rest for long
    this.page = this.ctx.pages()[0] || (await this.ctx.newPage());
    this.ctx.on('page', async (p) => { if ((await p.opener().catch(() => null)) === this.page) this.popup = p; });
    return this.page;
  }
  async close() { this.watching = null; for (const p of this.parked) p.watching = null; this.parked = []; await this.ctx?.close(); this.ctx = this.page = null; }

  async scan(arg = {}) {
    const g = await findSignIn(this.page);
    if (g) { // the page reader never runs here, so nothing typed on a sign-in page is ever read
      if (arg.mark !== undefined || arg.markButton) return null;
      return { url: this.page.url(), title: g.title, heading: g.heading, step: '', kind: g.over || 'login', signin: g, fields: [], buttons: [], errors: [] };
    }
    const broke = await this.page.evaluate(adaptPage).catch((e) => { if (/closed|destroyed|navigat|crash/i.test(e.message)) throw e; return ['shared']; });
    for (const b of broke) if (!this.broke.has(b)) { this.broke.add(b); this.log?.event('built-in help stopped working here', b); }
    if (arg.mark !== undefined || arg.markButton || arg.things) this.token = (this.token || 0) + 1;
    const s = await this.page.evaluate(scanPage, { ...arg, apply: APPLY, token: this.token });
    if (!s) return s;
    if (BLOCKED.test(s.title) || BLOCKED.test(s.heading)) s.kind = 'captcha';
    // A password or code box that looks like a plain text box is never listed.
    const kept = s.fields.filter(isSecret);
    if (kept.length) {
      s.fields = s.fields.filter((f) => !isSecret(f));
      // A form may ask for the password of a portfolio. That box stays the person's, and the rest of the form goes on.
      if (s.kind === 'form' && s.fields.length > 3 && kept.every((f) => /portfolio|website|work samples?|case stud/i.test(f.label))) s.yours = kept.map((f) => ({ label: f.label, needed: f.required && !f.value }));
      else s.kind = 'login';
    }
    for (const t of s.things || []) if (t.kind === 'box' && SECRET.test(t.name)) t.value = '';
    for (const f of s.fields) {
      f.step = s.step;
      if (['dropdown', 'search', 'list'].includes(f.type)) {
        const seen = this.lists[`${s.step}|${f.id}`];
        if (seen) f.options = seen;
        else if (f.value && this.forPerson(f, [f.value])) { f.options = [f.value]; f.hide = true; } // the person chose it, and the choice says what it is about
      }
      if (f.value && isPersonal(f)) f.value.split('; ').forEach((v) => { if (v.length > 3) this.secret.add(v); });
    }
    for (const v of this.secret) s.errors = s.errors.map((e) => e.replaceAll(v, '[answered]'));
    return s;
  }
  forPerson(f, options) { return !PLAIN.test(f.label) && needsPerson({ ...f, options }); }
  // An opened list can show that a vague question ("Please select") is one only the person may answer.
  mustAsk(f, options) {
    if (!this.forPerson(f, options)) return false;
    this.lists[`${f.step}|${f.id}`] = options;
    return !f.said;
  }
  async safely(run) {
    await this.page.evaluate(guardOn, FINAL.source);
    try { return await run(); } finally { await this.page.evaluate(guardOff).catch(() => {}); }
  }
  at(name) { return this.page.locator(`[data-opensubmit="${this.token}-${name}"]`).first(); }
  // Some Apply links open a new tab. Until something has been filled in, move over to it.
  async follow() {
    const p = this.popup; this.popup = null;
    if (!p || this.started || p.isClosed()) return;
    await p.waitForURL((u) => u.href !== 'about:blank', { timeout: 5000, waitUntil: 'commit' }).catch(() => {});
    await p.waitForLoadState('domcontentloaded', { timeout: 15000 }).catch(() => {});
    this.page = p;
  }
  // Did a click lead somewhere it shouldn't, or to a job that was already sent? Then close that page and say so.
  async wrongPlace() {
    const at = this.page.url();
    if (at === 'about:blank') return null;
    const ok = checkLink(at);
    const why = !ok.url ? ok.why : neverOpen(at) ? 'OpenSubmit does not use that site, because it limits accounts that use tools like this' : '';
    if (why) { this.result.stopped('unsafe link', why); await this.page.goto('about:blank'); return { state: 'unsafe_link', message: `The page led somewhere OpenSubmit won't go, so it was closed: ${why}. Tell the user.`, questions: [] }; }
    if (this.started || !isJobSite(new URL(at).hostname)) return null;
    const url = cleanUrl(at); const done = alreadySubmitted(url) || maybeSubmitted(url);
    if (done && done.dir !== this.log?.dir) this.result.stopped('already applied');
    if (done && done.dir !== this.log?.dir) return { state: done.status === 'submitted' ? 'already_applied' : 'maybe_applied', message: `This leads to a job that was ${done.status === 'submitted' ? 'already submitted' : 'maybe submitted before'}. Stop and tell the user. The record is in ${done.dir}`, questions: [] };
    this.landedOn = url; this.log?.alsoAt(url);
    return null;
  }
  async settle(before) {
    let last = ''; let calm = 0;
    for (let i = 0; i < 120; i++) { // real Workday pages can take a while
      await this.page.waitForTimeout(250);
      if (this.popup) await this.follow();
      const s = await this.scan().catch(() => null);
      // On a site it doesn't know, a page that has stopped changing is all there is going to be.
      if (s && !isJobSite(new URL(s.url).hostname)) {
        const now = JSON.stringify([s.url, s.kind, s.buttons.length, s.fields.length]);
        calm = now === last && !s.loading ? calm + 1 : 0; last = now;
        if (calm >= (before ? 48 : 12)) return s; // after a click, a slow site gets 12 seconds to answer
      }
      if (s && (s.kind !== 'unknown' || (await this.page.evaluate(embeddedForm))) && (!before || s.kind !== before.kind || s.step !== before.step || s.url !== before.url || s.errors.length)) return this.still();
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
    const s = await this.scan({ markButton: { text, section } });
    if (!s || stuck(s)) return false;
    if (await this.at('button').evaluate(sendsIt, { final: FINAL.source, next: /next/.test(text) })) return false;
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
    if (this.page?.isClosed()) this.started = false; // the person closed that form, so there is nothing to keep
    await this.browser();
    const back = this.waiting().find((p) => p.isFor(url));
    if (back) return this.takeBack(back);
    if (!this.isFor(url)) await this.park();
    this.reset(); this.log = null;
    this.url = ok.url; this.signInWhy = null;
    this.result.begin({ url, ai: this.ai, alone: this.alone });
    try { await this.page.goto(ok.url, { waitUntil: 'domcontentloaded' }); } catch (e) {
      const why = `could not open ${new URL(url).host} (${(e.message.match(/net::\w+|Timeout/) || ['no answer'])[0]})`; this.result.stopped('page did not open', why);
      // Chrome's own error page is still on its way in this tab and would push aside the next job too, so go on in a new one.
      const old = this.page; this.page = await this.ctx.newPage().catch(() => old); if (this.page !== old) await old.close().catch(() => {});
      throw new Error(why);
    }
    const landed = checkLink(this.page.url());
    if (!landed.url) { this.result.stopped('unsafe link', landed.why); await this.page.goto('about:blank'); return { state: 'unsafe_link', message: `The link led somewhere else, so it was closed: ${landed.why}. Tell the user.`, questions: [] }; }
    let s = await this.settle();
    this.landedOn = null;
    this.job = s.heading || s.title;
    // If the known way breaks somewhere, the AI goes on from wherever that left the page.
    let posting = null;
    try { s = await this.unframe(s); this.job = s.heading || s.title; posting = await readPosting(this.page); s = await this.reach(s); } catch (e) { this.broke.add(`the way to the form (${e.message.split('\n')[0].slice(0, 100)})`); s = await this.settle(); }
    const bad = await this.wrongPlace();
    if (bad) return bad;
    if (!['closed', 'already_applied'].includes(s.kind)) { this.log = new AppLog(url, this.job); await startDocuments(this.log, this.job, posting); for (const b of this.broke) this.log.event('built-in help stopped working here', b); if (this.landedOn) this.log.alsoAt(this.landedOn); }
    return this.view(s);
  }
  // Filled forms the person hasn't sent yet keep their own tab, so going on to the next job never throws one away.
  // Each is a copy of this harness that holds on to its page and its answers, and watches for the person's own Submit.
  isFor(url) { const k = jobKey(url); return Boolean(this.log) && (this.log.rec.key === k || (this.log.rec.also || []).includes(k)); }
  waiting() {
    for (const p of this.parked) if (p.log.rec.status === 'submitted') this.sent.push(p.job); // for confirmSubmitted
    return (this.parked = this.parked.filter((p) => !p.page.isClosed() && p.log.rec.status !== 'submitted'));
  }
  setAside() {
    if (this.alone || !this.started || !this.log || this.log.rec.status === 'submitted') return null;
    const p = Object.assign(Object.create(Object.getPrototypeOf(this)), this, { parked: [], popup: null, busy: 0, looking: null });
    this.watching = null; p.watch(); this.parked.push(p);
    return p;
  }
  async park() { if (!this.setAside()) return; this.page = await this.ctx.newPage(); }
  async takeBack(p) {
    p.watching = null; await p.quiet();
    this.parked = this.parked.filter((x) => x !== p);
    const { parked, busy, turn } = this; const empty = this.setAside() ? null : this.page;
    Object.assign(this, p, { parked, busy, turn: turn + 1 });
    if (empty && empty !== this.page) await empty.close().catch(() => {});
    await this.page.bringToFront().catch(() => {});
    if (this.log.rec.status === 'ready') this.watch(); // it was on its last page, so the person may press Submit any moment
    return { ...this.view(await this.scan()), still_filled: 'This form was still open, with everything filled in before.' };
  }
  // The job was given up, so its tab need not be kept.
  letGo(key) { if (this.log?.rec.key === key) this.started = false; }
  // A form shown in a frame is opened by itself, because scanPage only reads the top page.
  async unframe(s) {
    if (this.started) return s; // leaving the page would lose what was filled in
    const inner = await this.page.evaluate(embeddedForm);
    if (!inner || !checkLink(inner).url || s.kind === 'closed') return s;
    await this.page.goto(inner, { waitUntil: 'load' });
    return this.settle();
  }
  // From the job page to the form. Also used after the person signs in, because some sites send them back to the start.
  async reach(s) {
    if (await this.page.evaluate(declineCookies)) await this.page.waitForTimeout(500);
    s = await this.reachForm(s);
    if (s.kind === 'login') s = await this.passSignIn(s);
    return s;
  }
  async passSignIn(s) {
    let r = await this.accounts.signIn(this.page, [this.url, this.log?.rec.url]);
    if (r.again) { // the emailed link is done, so start from the job and sign in
      await this.page.goto(this.url, { waitUntil: 'domcontentloaded' });
      const now = await this.reachForm(await this.settle());
      if (now.kind !== 'login') return now;
      r = await this.accounts.signIn(this.page, [this.url, this.log?.rec.url]);
      if (r.again) r = { why: 'the site keeps asking to verify the email' };
    }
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
    if (s.kind === 'job' && this.started) return s; // an Apply button after the form may be the one that sends it
    s = await this.unframe(s);
    if (s.kind === 'job') { await this.press(APPLY); s = await this.unframe(await this.settle(s)); }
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
    return `${this.signInWhy ? `OpenSubmit could not sign in by itself: ${this.signInWhy}. ` : ''}Ask the user to ${what} in the open Chrome window, on ${s.signin?.site || 'the company site'}.${warn ? ` Tell the user this warning first: ${warn}` : ''} Then call get_questions, which waits for them and carries on. Working through a batch and the user is not here? Call finish_job with "needs_user" and this reason, then next_job. Never ask for their password or a code.`;
  }

  // What the AI sees: the questions, nothing else.
  view(s, last) {
    this.result.see(s, { job: this.job, why: this.signInWhy, failed: Object.keys(this.trouble), last });
    const says = {
      closed: 'This job is closed. Tell the user and stop.',
      already_applied: 'The site says the user already applied for this job. Tell them and stop.',
      captcha: 'There is a CAPTCHA. Ask the user to do it in the open Chrome window, then call get_questions again.',
      job: this.started ? 'Only an Apply button is left. Ask the user to look at the Chrome window and press it themselves.' : LOOK,
      review: 'Last page. The site shows everything that was filled in. Ask the user to check it in the Chrome window.',
      submitted: 'The application went through.',
      unknown: LOOK,
    };
    return {
      state: s.kind, job: this.job, page: s.step || undefined, message: s.kind === 'login' ? this.signInHelp(s) : says[s.kind],
      ...(s.signin && signInWarning(s.url, this.url) ? { warning: signInWarning(s.url, this.url) } : {}),
      questions: s.fields.map((f) => ({
        id: f.id, type: f.type,
        ...(f.required ? { required: true } : {}),
        ...(f.value ? { value: isPersonal(f) ? '[answered]' : f.value.length > 80 ? `${f.value.slice(0, 80)}...` : f.value } : {}),
        ...(!f.options || f.hide ? {} : f.options.length <= MANY ? { options: f.options } : { note: `${f.options.length} choices, too many to show. Send your answer. If it is not on the list, nothing changes and the closest choices come back` }), ...(f.format ? { format: f.format } : {}),
        ...(needsPerson(f) ? { ask_user: true } : {}), ...(f.about && !f.value ? { about: f.about } : {}),
        ...(!f.value && confirmedAnswer(f) !== undefined ? { confirmed_answer: confirmedAnswer(f) } : {}),
      })),
      ...(s.errors.length ? { errors_on_page: s.errors } : {}),
      ...(s.yours?.length ? { left_to_the_user: s.yours.map((x) => x.label) } : {}),
      ...(s.captcha && s.kind === 'form' ? { captcha: 'There is a CAPTCHA on this form. Fill in everything else first. The user does the CAPTCHA at the end, in the Chrome window.' } : {}),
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

  // A cookie bar can lie on top of a choice and swallow the click, so then click the choice itself. It is read back later either way.
  async tick(box, on) {
    await box.setChecked(on, { force: true, timeout: 3000 }).catch(() => {});
    if ((await box.isChecked()) !== on) await box.evaluate((el) => el.click());
  }
  async fillOne(id, value, said, saved) {
    const at = (m) => this.at(m);
    await this.closeLists();
    const s = await this.scan({ mark: id });
    const f = s?.fields.find((x) => x.id === id);
    if (!f) return { ok: false, why: 'question not on this page' };
    if (stuck(s)) return { ok: false, why: `the page needs the user (${s.kind})` };
    if (needsPerson(f) && !said) return { ask: true }; // looked at again, because pages change while they are filled
    f.said = said;
    // Only an opened list shows how this site words the saved answer ("Man" may be "Male"). No clear match means the person answers.
    const own = (options) => { if (!saved) return true; const v = standingAnswer({ ...f, options }); if (v !== undefined) value = v; return v !== undefined; };
    if (saved && f.options?.length && !own(f.options)) return { ask: true };

    if (f.type === 'list') {
      let ask = false;
      const r = await fillList(this, f, value, (want, options) => { if (!options.length) return null; ask = this.mustAsk(f, options) || !own(options); return ask ? null : pick(saved ? value : want, options); });
      return ask ? { ask: true } : r;
    }
    if (f.yesno) return fillYesNo(this, f, value);
    let picked;
    if (f.type === 'text' || f.type === 'long_text') {
      if (f.format && !new RegExp(`^${f.format.replace(/[MDY]/g, '\\d')}$`).test(String(value))) return { ok: false, why: `write the date as ${f.format}` };
      const gone = async (e) => { if (!/Timeout/.test(e.message) || await at('field').count()) throw e; };
      // A page can put a new box in place of this one just after it was found. Then find it once more.
      try { await at('field').fill(String(value), { timeout: 2000 }); } catch (e) {
        if (!/Timeout|detached|not attached/i.test(e.message)) throw e;
        const again = await this.scan({ mark: id });
        if (again?.fields.find((x) => x.id === id)?.type !== f.type) throw e;
        await at('field').fill(String(value));
      }
      // Boxes that shape a date as it is typed ignore text that arrives all at once.
      if (f.format && (await at('field').inputValue()) !== String(value)) { await at('field').click(); await at('field').fill(''); await at('field').pressSequentially(String(value), { delay: 30 }); }
      if (f.calendar) await this.page.keyboard.press('Escape'); // closes the calendar, and keeps the date
      await at('field').blur({ timeout: 2000 }).catch(gone); // swapped while typing: what it says is read back later anyway
    }
    else if (f.type === 'select') {
      const o = pick(value, f.options) || pickPlace(f.label, value, f.options);
      if (!o) return { ok: false, why: 'not one of the options', ...closest(value, f.options) };
      await at('field').selectOption({ index: await at('field').evaluate((el, t) => [...el.options].findIndex((x) => x.text.replace(/\s+/g, ' ').replace(/\s*\*\s*$/, '').trim() === t), o) });
      picked = o;
    } else if (f.type === 'file') {
      // A web page could talk an AI into uploading something private, so any file but the resume needs the person's word.
      // The resume and letter OpenSubmit made for this job count too.
      if (!said && value !== documentFor(this, f)?.value && path.resolve(String(value)) !== path.resolve(String(loadProfile()?.resume || ''))) return { ok: false, why: 'only the resume in the profile can be uploaded without asking. For another file, ask the user, then send it with its id in user_said' };
      const unfit = String(value) === loadProfile()?.resume ? null : notADocument(value);
      if (unfit) return { ok: false, why: unfit };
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
      const targets = f.type === 'checkbox' ? ['field'] : list.map((v) => f.options.indexOf(pick(v, f.options) || pickPlace(f.label, v, f.options))).map((i) => (i < 0 ? null : `opt-${i}`));
      if (targets.includes(null)) return { ok: false, why: 'not one of the options', ...closest(list.filter((v) => !pick(v, f.options) && !pickPlace(f.label, v, f.options)), f.options) };
      const on = f.type === 'checkbox' ? YES.test(String(value)) : true;
      if (f.type === 'choices') { for (let i = 0; i < f.options.length; i++) if (!targets.includes(`opt-${i}`)) await this.tick(at(`opt-${i}`), false); }
      if (list.length) picked = targets.map((t) => f.options[Number(t.slice(4))]);
      for (const t of targets) await this.tick(at(t), on);
    } else if (f.type === 'dropdown') {
      await this.clickOn(at('field'));
      const options = await this.waitOptions();
      if (this.mustAsk(f, options) || !own(options)) { await this.closeLists(); return { ask: true }; }
      const o = pick(value, options) || pickPlace(f.label, value, options);
      if (!o) { await this.closeLists(); return { ok: false, why: 'not one of the options', ...closest(value, options) }; }
      await this.clickOn(this.page.locator(`[data-opensubmit-option="${options.indexOf(o)}"]`).first());
      picked = o;
    } else if (f.type === 'search') return this.fillSearch(f, value, at, own, () => value);
    return { ok: true, picked };
  }

  // Search boxes are where Workday goes wrong: they pick things by themselves and stay open.
  // A list of answers (such as skills) goes in one at a time. The ones with no exact match are left out and reported.
  async fillSearch(f, value, at, own = () => true, current = () => value) {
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
    // Look at the list before touching what is already there.
    await this.openSearch(at); await this.page.waitForTimeout(150);
    const first = await this.page.evaluate(openOptions);
    await this.closeLists();
    if (this.mustAsk(f, first) || !own(first)) return { ask: true };
    value = current();
    await undo(0);
    const picked = []; const missed = [];
    for (const v of Array.isArray(value) ? value : [value]) {
      const r = await this.searchOne(f, String(v), at, now, undo, picked.length);
      if (r.ask) { await undo(0); return r; }
      if (r.ok) picked.push(r.picked); else missed.push({ value: String(v), ...r });
      await this.closeLists();
    }
    if (!missed.length) return { ok: true, picked };
    const { ok, value: _, ...why } = missed[0];
    if (!Array.isArray(value)) return { ok, ...why };
    return { ok: picked.length > 0, picked, left_out: missed.map((m) => ({ value: m.value, why: m.why, options: m.options })), ...(picked.length ? {} : why) };
  }
  // Some sites lay part of the control itself over the box, and a cookie bar can lie over anything. A plain click waits for ever on both.
  async clickOn(spot) {
    try { await spot.click({ timeout: 3000 }); return; } catch (e) { if (!/Timeout|intercept/i.test(e.message)) throw e; }
    const own = await spot.evaluate((el) => {
      const r = el.getBoundingClientRect(); const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      let p = el; for (let i = 0; i < 3 && p.parentElement && p.parentElement !== document.body; i++) p = p.parentElement;
      const b = t?.closest('button, a, input[type="submit"], [role="button"], [role="link"]');
      return Boolean(t) && p.contains(t) && (!b || b === el || b.contains(el) || el.contains(b));
    });
    if (own) await spot.click({ force: true, timeout: 3000 }); else await spot.evaluate((el) => el.click());
  }
  async openSearch(at) {
    const b = await at('field').boundingBox();
    if (b && b.width > 4 && b.height > 4) await this.clickOn(at('field')); else { await this.clickOn(at('box')); await at('field').focus(); }
  }
  async searchOne(f, value, at, now, undo, had) {
    const steps = value.split(' > ');
    await this.scan({ mark: f.id }); await this.openSearch(at);
    let options = []; let o;
    for (let i = 0; i < steps.length; i++) {
      if (i === steps.length - 1) {
        if (steps.length === 1) { await this.page.keyboard.type(toType(f.label, steps[i])); await this.page.keyboard.press('Enter'); await this.page.waitForTimeout(700); }
        const list = await now();
        if (list.length > had) {
          const got = list.at(-1);
          if (this.mustAsk(f, [got])) return { ask: true };
          if (same(got, steps[i]) || pickPlace(f.label, steps[i], [got])) return { ok: true, picked: got };
          await undo(had);
          return { ok: false, why: `the site picked "${got}" by itself, so I removed it`, options: [got] };
        }
      }
      options = await this.waitOptions();
      const choose = (list) => pick(steps[i], list) || pickPlace(f.label, steps[i], list);
      o = choose(options);
      // Slow sites show the old list for a moment after a search.
      for (let t = 0; !o && t < 6; t++) { await this.page.waitForTimeout(250); options = await this.page.evaluate(openOptions); o = choose(options); }
      if (this.mustAsk(f, options)) return { ask: true };
      if (!o) {
        await this.scan({ mark: f.id }); await at('field').fill('', { force: true }); await this.closeLists();
        if ((await now()).length > had) await undo(had);
        return { ok: false, why: 'not on this site\'s list', ...closest(steps[i], options), ...(steps.length === 1 && options.length <= 15 ? { tip: 'If these are groups and the right choice is inside one, write it as "Group > Choice". If nothing fits, leave it blank.' } : {}) };
      }
      await this.clickOn(this.page.locator(`[data-opensubmit-option="${options.indexOf(o)}"]`).first());
      await this.page.waitForTimeout(400);
    }
    return { ok: true, picked: o };
  }

  // Fill many answers, then read the whole page again and compare. A wrong box is never reported as fine.
  // Boxes that came out wrong get one more try, because pages re-draw themselves while you type.
  async fill(answers, opts = {}) {
    this.busy++;
    await this.quiet();
    try {
      const out = await this.fillTwice(answers, opts);
      this.result.filled({ still_needed: out.still_needed, failed: Object.keys(this.trouble), answered: (opts.confirmed || []).filter((id) => out.filled.includes(id)).length });
      return out;
    } finally { this.busy--; this.turn++; }
  }
  async fillTwice(answers, opts) {
    await this.browser();
    const out = await this.fillAndCheck(answers, opts);
    const again = out.problems.filter((x) => x.wanted !== undefined);
    if (!again.length) return out;
    await this.page.waitForTimeout(400);
    const redo = await this.fillAndCheck(Object.fromEntries(again.map((x) => [x.id, this.wanted[x.id].value])), { ...opts, by: undefined, retry: true });
    return { ...redo, filled: [...new Set([...out.filled, ...redo.filled.filter((i) => i in answers)])], ask_user: [...new Set([...out.ask_user, ...redo.ask_user])], problems: [...out.problems.filter((x) => x.wanted === undefined), ...redo.problems] };
  }
  async fillAndCheck(answers, { by = 'your AI', confirmed = [], standing = [], retry = false } = {}) {
    await this.browser();
    const s = await this.scan();
    const out = { filled: [], ask_user: [], problems: [] };
    if (stuck(s)) return { ...out, state: s.kind, message: this.view(s).message, problems: [{ why: `nothing was filled, the page needs the user (${s.kind})` }] };
    if (Object.keys(answers).length || s.fields.some((f) => f.value)) this.started = true;
    await this.safely(async () => {
      for (const [id, value] of Object.entries(answers)) {
        const f = s.fields.find((x) => x.id === id);
        if (!f) { out.problems.push({ id, why: 'no question with this id on the page' }); continue; }
        if (value === '' || value == null) {
          // Leaving an optional box blank on purpose settles it, so it no longer holds up Submit.
          if (!f.value && !f.required && this.trouble[id]) { delete this.trouble[id]; delete this.wanted[id]; this.log?.event('left blank on purpose', id); }
          continue;
        }
        const saved = standing.includes(id); // the person answered this one once, during setup
        const said = saved || confirmed.includes(id) || (retry && this.confirmed.has(id));
        if (needsPerson(f) && !said) { out.ask_user.push(id); continue; }
        const wrong = wrongDocument(this, f, value, said);
        if (wrong) { out.problems.push({ id, why: wrong }); continue; }
        let r;
        try { r = await this.fillOne(id, value, said, saved); } catch (e) { r = { ok: false, why: e.message.split('\n')[0] }; }
        if (r.ask) { delete this.wanted[id]; out.ask_user.push(id); continue; }
        if (!r.ok) { this.trouble[id] = r.why; out.problems.push({ id, ...r, ok: undefined, ...(f.required ? {} : { optional: 'if nothing fits, answer it with "" to leave it blank' }) }); continue; }
        if (r.left_out) out.problems.push({ id, why: 'some answers have no exact match on this site\'s list, so they were left out', left_out: r.left_out });
        // The person said in the chat that something already filled in should be different.
        if (!retry && confirmed.includes(id) && this.wanted[id] && f.value && this.who[id] && this.who[id] !== 'you' && norm([].concat(value).join(' ')) !== norm(shouldSay(this.wanted[id]))) this.result.corrected(s.step, f, this.who[id], shouldSay(this.wanted[id]), [].concat(value).join('; '));
        this.wanted[id] = { value, type: f.type, picked: r.picked, before: retry ? this.wanted[id]?.before : f.value }; if (!retry) this.who[id] = saved ? 'you, saved during setup' : confirmed.includes(id) ? 'you' : by;
        if (confirmed.includes(id)) this.confirmed.add(id);
      }
      await this.closeLists();
    });
    const after = await this.scan();
    for (const [id, w] of Object.entries(this.wanted)) {
      // Some sites rename an upload box once it holds a file.
      const f = after.fields.find((x) => x.id === id) || (w.type === 'file' && after.fields.find((x) => x.type === 'file' && sameFile(x.value, w.value)));
      // Others take the box away and show the file's name instead.
      if (!f && w.type === 'file' && !after.errors.length && await this.page.evaluate((n) => document.body.innerText.toLowerCase().includes(n), path.basename(String(w.value)).toLowerCase())) { delete this.trouble[id]; if (id in answers) out.filled.push(id); continue; }
      if (!f) { if (id in answers) { this.trouble[id] = 'gone'; out.problems.push({ id, why: 'the question disappeared after filling, so it could not be checked' }); } continue; }
      const last = shouldSay(w);
      const good = matches(f, w);
      if (good) { delete this.trouble[id]; if (id in answers) { out.filled.push(id); if (['your AI', 'you'].includes(this.who[id])) rememberAnswer(f, w.value, { confirmed: this.who[id] === 'you', ...this.jobNow() }); } } else {
        this.trouble[id] = 'does not match'; out.problems.push({ id, why: 'the box does not say what we typed', ...(isPersonal(f) ? { wanted: '[personal]', page_says: f.value ? '[answered]' : '(blank)' } : { wanted: last, page_says: f.value || '(blank)' }) });
      }
    }
    out.still_needed = after.fields.filter((f) => f.required && !f.value).map((f) => f.id);
    // The usual way of working a control failed. The AI can look at the page and do it step by step.
    if (out.problems.some((x) => x.wanted !== undefined || BY_HAND.test(x.why))) out.next_try = 'Some controls did not work the usual way. Call look_at_page and use page_action on them, one step at a time.';
    return out;
  }

  // No AI needed for this part: it is the same on every application.
  async autofill() {
    const p = loadProfile();
    if (!p) return { problems: [{ why: 'No profile yet. Run "opensubmit init" or call save_profile.' }] };
    await this.browser();
    let s = await this.scan();
    if (stuck(s)) return this.fill({});
    const rows = async (re, count) => {
      // By number, not by place: Workable puts a new entry above the ones already saved.
      const nth = (x) => Number(x.match(/\d+/)?.[0] || 0);
      const secs = () => [...new Set(s.fields.map((f) => f.section).filter((x) => re.test(x)))].sort((x, y) => nth(x) - nth(y));
      const parent = s.buttons.find((b) => /^add( another)?$/i.test(b.text) && re.test(b.section))?.section;
      while (secs().length < count && parent) {
        const n = secs().length;
        if (!(await this.safely(() => this.press('^add( another)?$', parent)))) break;
        for (let i = 0; i < 20; i++) { await this.page.waitForTimeout(150); s = await this.scan(); if (secs().length > n) break; }
        if (secs().length === n) break;
      }
      return secs();
    };
    const work = (p.work || []).filter((w) => w.company); const edu = (p.education || []).filter((e) => e.school);
    const ws = await rows(/^(work )?experience|employment/i, work.length);
    const es = await rows(/^education/i, edu.length);

    const a = {}; const docs = {};
    const set = (f, v) => { if (v && !f.value) a[f.id] = v; };
    const contact = [
      [/^(legal )?first name|^given name/i, p.first_name], [/^(legal )?last name|^family name|^surname/i, p.last_name], [/^(full |legal |full legal )?name$/i, `${p.first_name} ${p.last_name}`.trim()],
      [/^e-?mail/i, p.email], [/^(mobile |cell )?phone( number)?$/i, p.phone], [/^(street )?address( line 1)?$/i, p.address], [/^city/i, p.city],
      [/^(state|province)\b(?! (your|the|any|why|how|if|whether|what|which|when|in|reasons?|briefly)\b)/i, p.state], [/^country( code| ?\/ ?(region|territory))?$/i, p.country], [/^(zip|postal)/i, p.zip], [/linkedin/i, fullLink(p.linkedin)], [/github/i, fullLink(p.github)], [/^(website|portfolio|personal site)/i, fullLink(p.website)],
    ];
    const jobMap = [[/title/i, 'title'], [/^(company|employer)/i, 'company'], [/^location/i, 'location'], [/^from|^start/i, 'from'], [/^to\b|^end/i, 'to'], [/description|^summary$/i, 'description']];
    const eduMap = [[/school|university|institution/i, 'school'], [/^degree/i, 'degree'], [/field of study|major|discipline/i, 'field'], [/gpa|overall result/i, 'gpa'], [/^from|^start/i, 'from'], [/^to\b|^end/i, 'to']];
    // A row that already holds another job or school is left alone, so two of them never get mixed.
    const taken = new Set(s.fields.filter((f) => {
      const wi = ws.indexOf(f.section); const ei = es.indexOf(f.section);
      return f.value && ((wi >= 0 && /^(company|employer)/i.test(f.label) && !same(f.value, work[wi]?.company)) || (ei >= 0 && /school|university|institution/i.test(f.label) && !same(f.value, edu[ei]?.school)));
    }).map((f) => f.section));
    for (const f of s.fields) {
      const d = documentFor(this, f); // the resume or cover letter made for this job
      if (d) { if (!f.value) { docs[f.id] = d; set(f, d.value); } continue; }
      const wi = ws.indexOf(f.section); const ei = es.indexOf(f.section);
      const row = wi >= 0 ? [work[wi], jobMap] : ei >= 0 ? [edu[ei], eduMap] : null;
      if (row) {
        const [data, map] = row; if (!data || taken.has(f.section)) continue;
        if (/currently work|^current role/i.test(f.label)) { if (data.current) set(f, 'yes'); continue; }
        const m = map.find(([re]) => re.test(f.label)); if (!m || (m[1] === 'to' && data.current)) continue;
        let v = data[m[1]]; if (f.type === 'date' && f.format === 'YYYY' && v) v = String(v).slice(-4);
        v = datePart(f.label, v);
        if (/^MM.YYYY$/.test(f.format || '') && /^\d{4}$/.test(v || '')) continue; // the profile has only the year, and a month is never made up
        if (!/YYYY/.test(v || '')) set(f, v);
      } else if (f.type === 'file' && /resume|\bcv\b|^upload$/i.test(`${f.section} ${f.label}`) && !/cover letter|transcript/i.test(f.label)) set(f, p.resume);
      // The phone box guesses a country by itself, and a wrong guess makes the number wrong.
      else if (f.type === 'list' && /^country code$/i.test(f.label) && p.country && !pickPlace(f.label, p.country, [f.value])) a[f.id] = p.country;
      else if (isLocation(f.label) || (f.type === 'list' && /^city$/i.test(f.label))) set(f, locationOf(p));
      // Someone else's details, or a question that only mentions one of these words.
      else if (!/\brefer|emergency|manager|supervisor|recruiter|relative|spouse|dependent|\bhear(d)? (about|of)\b|\b(find|found) (out|us)\b/i.test(`${f.section} ${f.label}`)) { const m = contact.find(([re]) => re.test(f.label)); if (m) set(f, m[1]); }
    }
    const standing = [];
    for (const f of s.fields) {
      if (f.value || a[f.id] || !needsPerson(f)) continue;
      const v = standingConsent(f) ? 'yes' : standingAnswer(f);
      if (v !== undefined) { a[f.id] = v; standing.push(f.id); }
    }
    const out = await this.fill(a, { by: 'your profile', standing });
    for (const [id, d] of Object.entries(docs)) {
      if (d.value) { if (out.filled.includes(id)) this.who[id] = d.by; } else { out.problems.push({ id, why: d.why, ...(d.optional ? { optional: 'or answer it with "" to leave it blank' } : {}) }); this.trouble[id] = d.why; }
    }
    // The person gave one OK for ordinary terms, so the log keeps the exact words that were agreed to.
    for (const f of s.fields) if (a[f.id] === 'yes' && f.type === 'checkbox' && standing.includes(f.id) && out.filled.includes(f.id)) this.log?.event('agreed to', [f.label, f.about].filter(Boolean).join('\n'));
    // Workable keeps an entry only once its own Save is pressed, and has one editor open at a time.
    let saved = false;
    for (const sec of [...new Set(s.fields.map((f) => f.section))].filter((x) => / \(not saved yet\)$/.test(x))) {
      const ids = s.fields.filter((f) => f.section === sec).map((f) => f.id);
      if (!ids.some((id) => out.filled.includes(id)) || out.problems.some((x) => ids.includes(x.id)) || out.still_needed.some((id) => ids.includes(id))) continue;
      if (!(await this.press('^(save|update)$', sec))) continue;
      await this.page.waitForTimeout(400);
      if ((await this.scan()).fields.some((f) => f.section === sec)) { out.problems.push({ id: sec, why: 'the site did not save this entry' }); return out; }
      ids.forEach((id) => { delete this.wanted[id]; });
      saved = true;
    }
    if (!saved) return out;
    const more = await this.autofill();
    return { ...more, filled: [...new Set([...out.filled, ...more.filled])], ask_user: [...new Set([...out.ask_user, ...more.ask_user])], problems: [...out.problems, ...more.problems] };
  }

  async next() {
    const s = await this.scan();
    if (s.kind !== 'form') return this.view(s);
    this.keep(s);
    if (s.buttons.some((b) => FINAL.test(b.text)) || !(await this.press(NEXT))) {
      // Greenhouse, Lever and Ashby are one page, so the record and the picture are made here.
      if (!s.errors.length && !Object.keys(this.trouble).length && !s.fields.some((f) => f.required && !f.value)) this.log?.status('ready');
      await this.shot('before-submit.png');
      const sure = s.buttons.some((b) => FINAL.test(b.text));
      this.watch();
      return { ...this.view(s, true), state: 'last_page', message: 'This looks like the last page: there is no Next button, or it would send the application. Ask the user to check it, and don\'t press Submit.', ...(sure ? {} : { tip: 'No Submit button was found either. If more pages should follow, call look_at_page and find the button that leads on.' }) };
    }
    this.started = true; this.wanted = {}; this.byHand = {};
    const n = await this.settle(s);
    if (n.step === s.step && n.url === s.url && n.errors.length) return { ...this.view(n), message: 'The site did not accept this page. Fix these first.' };
    if (n.kind === 'review') { this.log?.status('ready'); await this.shot('before-submit.png'); this.watch(); }
    const ids = (x) => JSON.stringify(x.fields.map((f) => f.id));
    if (n.kind === 'form' && n.step === s.step && n.url === s.url && ids(n) === ids(s)) return { ...this.view(n), message: 'The page did not move on, and it gives no reason. Call look_at_page to see what is missing, and use page_action for it.' };
    return this.view(n);
  }
  // Saves the page to the log. If a box no longer says what we typed, the person changed it, so the log says so.
  keep(s) {
    this.noticeChanges(s);
    this.kept.add(s.step);
    const who = { ...this.who };
    for (const f of s.fields) if (this.wanted[f.id] && !matches(f, this.wanted[f.id])) delete who[f.id];
    // What was clicked in place by the AI, on controls the page reader can't list.
    const extra = Object.values(this.byHand).filter((b) => !s.fields.some((f) => f.id === b.id));
    for (const b of extra) who[b.id] = b.by;
    this.log?.page(s.step, [...s.fields, ...extra], who);
  }
  // Waits for a look by watch() to finish. A look takes away the marks a step uses to find its box.
  async quiet() { await this.looking?.catch(() => {}); }
  jobNow() { return { job: this.job || '', key: this.log?.rec.key || '' }; }
  // Boxes that say something else than what was put there. The person changed them, so what was there was wrong.
  noticeChanges(s, watched) {
    const before = this.kept.has(s.step) ? this.log?.rec.pages[s.step || 'form'] || [] : [];
    for (const f of s.fields) {
      const w = this.wanted[f.id]; const by = this.who[f.id]; const old = w ? null : before.find((x) => x.question === f.id && x.answer && !x.answer.startsWith('['));
      if (!by || by === 'you' || f.type === 'file' || this.trouble[f.id] || (!f.value && !watched) || (w ? matches(f, w) : !old || old.answered_by !== by || old.answer === f.value)) continue;
      this.result.corrected(s.step, f, by, w ? shouldSay(w) : old.answer, f.value);
      rememberAnswer(f, f.value, { fixed: true, ...this.jobNow() });
    }
  }
  // On the last page the person reads, corrects and presses Submit in Chrome. This only looks, so both are written down without anyone telling the AI.
  watch() {
    if (this.alone || !this.log) return;
    const mine = this.watching = {}; const until = Date.now() + 2 * 36e5; const site = new URL(this.page.url()).host; let first = null;
    const again = () => { setTimeout(look, this.watchEvery || 2000).unref(); };
    const look = async () => {
      const on = () => this.watching === mine && this.page && !this.page.isClosed();
      if (!on() || Date.now() > until) return;
      const turn = this.turn;
      try {
        const s = this.busy ? null : await (this.looking = this.scan());
        if (!on() || new URL(this.page.url()).host !== site) return; // they went somewhere else
        // Another job on the same site. Sending that one says nothing about this one.
        const at = s && ['form', 'job', 'review'].includes(s.kind) && s.heading ? { path: new URL(s.url).pathname, heading: s.heading } : null;
        first ||= at;
        if (at && at.path !== first.path && at.heading !== first.heading) { this.watching = null; return; }
        if (s && !this.busy && turn === this.turn) {
          if (s.kind === 'form') this.noticeChanges(s, true);
          if (s.kind === 'submitted') { this.watching = null; await this.markSubmitted(); return; }
        }
      } catch { /* the page is moving, so look again later */ }
      again();
    };
    again();
  }
  // Answers about gender, race, disability and so on are blacked out. If that can't be done, there is no picture.
  async shot(name) {
    if (!this.log) return;
    try {
      if (await findSignIn(this.page)) { this.log.event('no picture saved', 'sign-in page'); return; }
      const mask = [];
      for (const fr of this.page.frames()) {
        await fr.evaluate(tagPersonal, { source: `${PERSONAL_SOURCE}|${SECRET.source}`, values: [...this.secret] });
        mask.push(fr.locator('[data-opensubmit-private]'));
      }
      await this.page.screenshot({ path: path.join(this.log.dir, name), fullPage: true, mask, maskColor: '#000000' });
    } catch (e) { this.log.event('no picture saved', e.message.split('\n')[0]); }
  }

  // Everything that has to be true before Submit. Returns the reasons to stop.
  async reasonsToStop(s) {
    const stop = [];
    if (loadConfig().auto_submit !== true) stop.push('auto-submit is off, so the user presses Submit');
    if (!this.log) stop.push('no job was opened with open_job');
    if (stuck(s) || s.captcha) stop.push(`the page needs the user (${s.captcha ? 'captcha' : s.kind})`);
    if (s.yours?.some((x) => x.needed)) stop.push('a password box is left for the user');
    if (s.errors.length) stop.push(`the page shows errors: ${s.errors.join(', ')}`);
    const blank = s.fields.filter((f) => f.required && !f.value).map((f) => f.id);
    for (const [step, list] of Object.entries(this.log?.rec.pages || {})) if (step !== (s.step || 'form')) blank.push(...list.filter((f) => f.required && !f.answer).map((f) => `${step}: ${f.question}`));
    if (blank.length) stop.push(`required and blank: ${blank.join(', ')}`);
    if (Object.keys(this.trouble).length) stop.push(`could not fill correctly: ${Object.keys(this.trouble).join(', ')}`);
    const changed = s.fields.filter((f) => this.wanted[f.id] && !this.trouble[f.id] && !matches(f, this.wanted[f.id])).map((f) => f.id);
    if (changed.length) stop.push(`changed since it was filled: ${changed.join(', ')}`);
    const unsure = Object.values(this.byHand).filter((b) => !b.sure).map((b) => b.id);
    if (unsure.length) stop.push(`clicked, but could not be read back: ${unsure.join(', ')}`);
    if (this.log && alreadySubmitted(this.log.rec.url)) stop.push('already submitted');
    if (this.log && maybeSubmitted(this.log.rec.url)) stop.push('Submit was already pressed once, with no confirmation');
    if (!s.buttons.some((b) => SUBMIT.test(b.text))) stop.push('there is no Submit button here');
    return stop;
  }
  // Only ever works when the user has switched auto-submit on themselves, and only if nothing looks off.
  async submit() {
    this.watching = null;
    await this.browser();
    // An error can repeat an answer, so its words stay out of the log.
    const no = (why) => { this.log?.event('stopped before submit', why.map((w) => w.replace(/^(the page shows errors).*/s, '$1'))); return { state: 'not_submitted', why, message: 'Ask the user to check the Chrome window and press Submit themselves.' }; };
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
  // After the person says they pressed Submit: looks at this form and at the ones filled before it.
  async confirmSubmitted() {
    for (const p of this.waiting()) { await p.quiet(); if ((await p.markSubmitted().catch(() => null))?.state === 'submitted') p.watching = null; }
    const left = this.waiting().map((p) => p.job); const now = await this.markSubmitted(); const sent = this.sent.splice(0);
    return { ...now, ...(sent.length ? { also_submitted: sent } : {}), ...(left.length ? { not_sent_yet: left } : {}) };
  }
  async markSubmitted() {
    await this.browser();
    const s = await this.scan();
    if (s.kind !== 'submitted') return { state: s.kind, message: `No confirmation page yet for ${this.job || 'this job'}.` };
    await this.shot('after-submit.png'); this.log?.status('submitted');
    return { state: 'submitted', record: this.log?.dir };
  }
}
