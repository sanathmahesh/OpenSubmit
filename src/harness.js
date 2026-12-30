// The hands. The AI decides what to say; this does the clicking, typing and double-checking.
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { scanPage, openLists, openOptions, emptySpot } from './scan.js';
import { needsPerson, isPersonal, norm } from './rules.js';
import { home, loadProfile, loadConfig, savedAnswer, rememberAnswer, AppLog, alreadySubmitted } from './store.js';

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
  const w = norm(want);
  const starts = options.filter((o) => norm(o).startsWith(`${w} `));
  return starts.length === 1 ? starts[0] : null;
};

export class Harness {
  constructor() { this.who = {}; this.wanted = {}; this.confirmed = new Set(); this.trouble = {}; }

  async browser() {
    if (this.page && !this.page.isClosed()) return this.page;
    const opts = { headless: process.env.OPENSUBMIT_HEADLESS === '1', viewport: process.env.OPENSUBMIT_HEADLESS === '1' ? { width: 1280, height: 900 } : null };
    if (process.env.OPENSUBMIT_CHROME) opts.executablePath = process.env.OPENSUBMIT_CHROME; else opts.channel = 'chrome';
    this.ctx = await chromium.launchPersistentContext(path.join(home(), 'browser'), opts);
    this.page = this.ctx.pages()[0] || (await this.ctx.newPage());
    return this.page;
  }
  async close() { await this.ctx?.close(); this.ctx = this.page = null; }

  scan(arg = {}) {
    if (arg.mark !== undefined || arg.markButton) this.token = (this.token || 0) + 1;
    return this.page.evaluate(scanPage, { ...arg, token: this.token });
  }
  at(name) { return this.page.locator(`[data-opensubmit="${this.token}-${name}"]`).first(); }
  async settle(before) {
    for (let i = 0; i < 40; i++) {
      await this.page.waitForTimeout(250);
      const s = await this.scan().catch(() => null);
      if (s && s.kind !== 'unknown' && (!before || s.kind !== before.kind || s.step !== before.step || s.url !== before.url || s.errors.length)) { await this.page.waitForTimeout(300); return this.scan(); }
    }
    return this.scan();
  }
  async press(text, section) {
    if (/submit/i.test(text)) throw new Error('press() never clicks a Submit button');
    if ((await this.scan({ markButton: { text, section } })) === null) return false;
    await this.at('button').click();
    return true;
  }

  async open(url) {
    const done = alreadySubmitted(url);
    if (done) return { state: 'already_applied', message: `You already submitted this one. The record is in ${done.dir}` };
    await this.browser();
    this.who = {}; this.wanted = {}; this.confirmed = new Set(); this.trouble = {};
    await this.page.goto(url, { waitUntil: 'domcontentloaded' });
    let s = await this.settle();
    this.job = s.heading || s.title;
    if (s.kind === 'job') { await this.press('^(apply|apply now|apply for this job)$'); s = await this.settle(s); }
    if (s.kind === 'apply_choice') { await this.press('^apply manually$'); s = await this.settle(s); }
    if (s.kind !== 'closed') this.log = new AppLog(url, this.job);
    return this.view(s);
  }

  // What the AI sees: the questions, nothing else.
  view(s) {
    const says = {
      closed: 'This job is closed. Tell the user and stop.',
      login: 'This company wants an account. Ask the user to sign in or create it themselves in the open Chrome window, then call get_questions again. Never ask for their password.',
      captcha: 'There is a CAPTCHA. Ask the user to do it in the open Chrome window, then call get_questions again.',
      review: 'Last page. Everything filled is listed. Ask the user to check it in the Chrome window.',
      submitted: 'The application went through.',
      unknown: 'No form found yet. Ask the user to look at the Chrome window.',
    };
    return {
      state: s.kind, job: this.job, page: s.step || undefined, message: says[s.kind],
      questions: s.fields.map((f) => ({
        id: f.id, type: f.type,
        ...(f.required ? { required: true } : {}),
        ...(f.value ? { value: isPersonal(f.label) ? '[answered]' : f.value.length > 80 ? `${f.value.slice(0, 80)}...` : f.value } : {}),
        ...(f.options ? { options: f.options } : {}), ...(f.format ? { format: f.format } : {}),
        ...(needsPerson(f.label) ? { ask_user: true } : {}),
        ...(!f.value && savedAnswer(f.label) !== undefined ? { answer_used_before: savedAnswer(f.label) } : {}),
      })),
      ...(s.errors.length ? { errors_on_page: s.errors } : {}),
    };
  }
  async questions() { await this.browser(); return this.view(await this.scan()); }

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

    if (f.type === 'text' || f.type === 'long_text') { await at('field').fill(String(value)); await at('field').blur(); }
    else if (f.type === 'select') {
      const o = pick(value, f.options);
      if (!o) return { ok: false, why: 'not one of the options', options: closest(value, f.options) };
      await at('field').selectOption({ label: o });
    } else if (f.type === 'file') {
      if (!fs.existsSync(value)) return { ok: false, why: `file not found: ${value}` };
      await at('field').setInputFiles(value); await this.page.waitForTimeout(500);
    } else if (f.type === 'date') {
      const parts = String(value).split(/[/-]/); const want = f.format.split('/');
      if (parts.length !== want.length || parts.some((p, i) => !/^\d+$/.test(p) || p.length > want[i].length)) return { ok: false, why: `write the date as ${f.format}` };
      for (let i = 0; i < want.length; i++) { await at(`part-${i}`).click(); await this.page.keyboard.type(parts[i].padStart(want[i].length, '0')); }
    } else if (f.type === 'choice' || f.type === 'choices' || f.type === 'checkbox') {
      const list = f.type === 'checkbox' ? [] : (Array.isArray(value) ? value : [value]);
      const targets = f.type === 'checkbox' ? ['field'] : list.map((v) => f.options.findIndex((o) => same(o, v))).map((i) => (i < 0 ? null : `opt-${i}`));
      if (targets.includes(null)) return { ok: false, why: 'not one of the options', options: f.options };
      const on = f.type === 'checkbox' ? /^(yes|true|on|1)$/i.test(String(value)) : true;
      for (const t of targets) await at(t).setChecked(on, { force: true });
    } else if (f.type === 'dropdown') {
      await at('field').click();
      const options = await this.waitOptions();
      const o = pick(value, options);
      if (!o) { await this.closeLists(); return { ok: false, why: 'not one of the options', options: closest(value, options.filter((x) => !/^select one$/i.test(x)), 20) }; }
      await this.page.locator(`[data-opensubmit-option="${options.indexOf(o)}"]`).first().click();
    } else if (f.type === 'search') return this.fillSearch(f, String(value), at);
    return { ok: true };
  }

  // Search boxes are where Workday goes wrong: they pick things by themselves and stay open.
  async fillSearch(f, value, at) {
    const clear = async () => {
      for (let i = 0; i < 6 && (await this.read(f.id))?.value; i++) {
        await this.scan({ mark: f.id }); await at('field').click(); await this.page.keyboard.press('Backspace'); await this.page.waitForTimeout(150);
      }
    };
    await clear();
    const steps = value.split(' > ');
    await this.scan({ mark: f.id }); await at('field').click();
    let options = [];
    for (let i = 0; i < steps.length; i++) {
      if (i === steps.length - 1) {
        if (steps.length === 1) { await this.page.keyboard.type(steps[i]); await this.page.keyboard.press('Enter'); await this.page.waitForTimeout(700); }
        const got = (await this.read(f.id))?.value;
        if (got) {
          if (same(got, steps[i])) return { ok: true };
          await clear(); await this.closeLists();
          return { ok: false, why: `the site picked "${got}" by itself, so I removed it`, options: [got] };
        }
      }
      options = await this.waitOptions();
      const o = pick(steps[i], options);
      if (!o) {
        await this.scan({ mark: f.id }); await at('field').fill(''); await this.closeLists();
        return { ok: false, why: 'not on this site\'s list', options: closest(steps[i], options), ...(steps.length === 1 ? { tip: 'If the right choice is inside a group, write it as "Group > Choice". If nothing fits, leave it blank.' } : {}) };
      }
      await this.page.locator(`[data-opensubmit-option="${options.indexOf(o)}"]`).first().click();
      await this.page.waitForTimeout(400);
    }
    return { ok: true };
  }

  // Fill many answers, then read the whole page again and compare. A wrong box is never reported as fine.
  // Boxes that came out wrong get one more try, because pages re-draw themselves while you type.
  async fill(answers, opts = {}) {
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
      if (value === '' || value == null) continue;
      if (needsPerson(f.label) && !confirmed.includes(id) && !(retry && this.confirmed.has(id))) { out.ask_user.push(id); continue; }
      let r;
      try { r = await this.fillOne(f, value); } catch (e) { r = { ok: false, why: e.message.split('\n')[0] }; }
      if (!r.ok) { this.trouble[id] = r.why; out.problems.push({ id, ...r, ok: undefined }); continue; }
      this.wanted[id] = { value, type: f.type }; if (!retry) this.who[id] = confirmed.includes(id) ? 'you' : by;
      if (confirmed.includes(id)) this.confirmed.add(id);
    }
    await this.closeLists();
    const after = await this.scan();
    for (const [id, w] of Object.entries(this.wanted)) {
      const f = after.fields.find((x) => x.id === id);
      if (!f) continue;
      const last = String(Array.isArray(w.value) ? w.value.join('; ') : w.value).split(' > ').at(-1);
      const good = w.type === 'file' ? f.value.includes(path.basename(w.value)) : w.type === 'checkbox' ? Boolean(f.value) === /^(yes|true|on|1)$/i.test(last)
        : w.type === 'date' ? norm(f.value) === norm(last.split(/[/-]/).map((p, i) => p.padStart((f.format.split('/')[i] || '').length, '0')).join('/'))
          : ['text', 'long_text'].includes(w.type) ? f.value.replace(/[^\p{L}\p{N}]/gu, '') === last.replace(/[^\p{L}\p{N}]/gu, '') : same(f.value, last) || norm(f.value).startsWith(`${norm(last)} `);
      if (good) { delete this.trouble[id]; if (id in answers) { out.filled.push(id); if (this.who[id] === 'your AI') rememberAnswer(f.label, w.value); } } else {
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
      [/^(legal )?first name|^given name/i, p.first_name], [/^(legal )?last name|^family name|^surname/i, p.last_name], [/^(full )?name$/i, `${p.first_name} ${p.last_name}`.trim()],
      [/^e-?mail/i, p.email], [/^(mobile |cell )?phone( number)?$/i, p.phone], [/^(street )?address( line 1)?$/i, p.address], [/^city/i, p.city],
      [/^state/i, p.state], [/^(zip|postal)/i, p.zip], [/linkedin/i, p.linkedin], [/github/i, p.github], [/^(website|portfolio|personal site)/i, p.website],
    ];
    const jobMap = [[/title/i, 'title'], [/^(company|employer)/i, 'company'], [/^location/i, 'location'], [/^from|^start/i, 'from'], [/^to\b|^end/i, 'to'], [/description/i, 'description']];
    const eduMap = [[/school|university|institution/i, 'school'], [/^degree/i, 'degree'], [/field of study|major|discipline/i, 'field'], [/gpa|overall result/i, 'gpa'], [/^from|^start/i, 'from'], [/^to\b|^end/i, 'to']];
    for (const f of s.fields) {
      const wi = ws.indexOf(f.section); const ei = es.indexOf(f.section);
      const row = wi >= 0 ? [work[wi], jobMap] : ei >= 0 ? [edu[ei], eduMap] : null;
      if (row) {
        const [data, map] = row; if (!data) continue;
        if (/currently work/i.test(f.label)) { if (data.current) set(f, 'yes'); continue; }
        const m = map.find(([re]) => re.test(f.label)); if (!m || (m[1] === 'to' && data.current)) continue;
        let v = data[m[1]]; if (f.type === 'date' && f.format === 'YYYY' && v) v = String(v).slice(-4);
        if (!/YYYY/.test(v || '')) set(f, v);
      } else if (f.type === 'file' && /resume|cv|upload/i.test(f.label)) set(f, p.resume);
      else { const m = contact.find(([re]) => re.test(f.label)); if (m) set(f, m[1]); }
    }
    return this.fill(a, { by: 'your profile' });
  }

  async next() {
    const s = await this.scan();
    if (s.kind !== 'form') return this.view(s);
    this.log?.page(s.step, s.fields, this.who);
    if (!(await this.press('^(next|continue|save and continue)$'))) return { ...this.view(s), state: 'last_page', message: 'There is no Next button, so this is the last page. Ask the user to check it, and don\'t press Submit.' };
    this.wanted = {};
    const n = await this.settle(s);
    if (n.step === s.step && n.url === s.url && n.errors.length) return { ...this.view(n), message: 'The site did not accept this page. Fix these first.' };
    if (n.kind === 'review') { this.log?.status('ready'); await this.shot('before-submit.png'); }
    return this.view(n);
  }
  async shot(name) { if (this.log) await this.page.screenshot({ path: path.join(this.log.dir, name), fullPage: true }).catch(() => {}); }

  // Only ever works when the user has switched auto-submit on themselves, and only if nothing looks off.
  async submit() {
    const s = await this.scan();
    const stop = [];
    if (!loadConfig().auto_submit) stop.push('auto-submit is off, so the user presses Submit');
    if (s.kind === 'captcha' || s.kind === 'login') stop.push(`the page needs the user (${s.kind})`);
    if (s.errors.length) stop.push(`the page shows errors: ${s.errors.join(', ')}`);
    const blank = s.fields.filter((f) => f.required && !f.value).map((f) => f.id);
    if (blank.length) stop.push(`required and blank: ${blank.join(', ')}`);
    if (Object.keys(this.trouble).length) stop.push(`could not fill correctly: ${Object.keys(this.trouble).join(', ')}`);
    if (this.log && alreadySubmitted(this.log.rec.url)) stop.push('already submitted');
    if (!s.buttons.some((b) => /^submit( application)?$/i.test(b.text))) stop.push('there is no Submit button here');
    if (stop.length) { this.log?.event('stopped before submit', stop); return { state: 'not_submitted', why: stop, message: 'Ask the user to check the Chrome window and press Submit themselves.' }; }
    if (s.fields.length) this.log?.page(s.step, s.fields, this.who);
    await this.shot('before-submit.png');
    await this.scan({ markButton: { text: '^submit( application)?$' } });
    await this.at('button').click();
    const n = await this.settle(s);
    await this.shot('after-submit.png');
    this.log?.status(n.kind === 'submitted' ? 'submitted' : 'unclear');
    return n.kind === 'submitted' ? { state: 'submitted', record: this.log?.dir } : { state: 'unclear', message: 'Submit was clicked but there was no confirmation. Ask the user to look. Do not try again.' };
  }
  async markSubmitted() { const s = await this.scan(); if (s.kind !== 'submitted') return { state: s.kind, message: 'No confirmation page yet.' }; await this.shot('after-submit.png'); this.log?.status('submitted'); return { state: 'submitted', record: this.log?.dir }; }
}
