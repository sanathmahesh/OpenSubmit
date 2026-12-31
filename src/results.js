// How each application went, so it can be measured instead of guessed: finished or not and why, what was corrected, how often it
// needed the person, how long it took, on which site and with which AI. It stays on this computer.
// Whether something was sent is never decided here. That comes from the application log.
import crypto from 'node:crypto';
import { change, read } from './jobs/files.js';
import { isPersonal, norm } from './rules.js';
import { jobKey } from './store.js';
import { owner } from './safety.js';
import { everyApplication } from './tracker/data.js';

const FILE = 'results.json'; // one entry for each time a job was opened
const KEEP = 3000;
const clip = (s, n = 200) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const SITES = { 'myworkdayjobs.com': 'Workday', 'myworkdaysite.com': 'Workday', 'myworkday.com': 'Workday', 'workday.com': 'Workday', 'greenhouse.io': 'Greenhouse', 'lever.co': 'Lever', 'ashbyhq.com': 'Ashby', 'workable.com': 'Workable', 'smartrecruiters.com': 'SmartRecruiters', 'icims.com': 'iCIMS', 'taleo.net': 'Taleo' };
const siteOf = (url) => { try { const h = new URL(url).hostname; return SITES[owner(h)] || h.replace(/^www\./, ''); } catch { return ''; } };
const aiName = (n) => (/claude-code/i.test(n) ? 'Claude Code' : /codex/i.test(n) ? 'Codex' : /antigravity/i.test(n) ? 'Antigravity' : /^claude/i.test(n) ? 'Claude' : clip(n, 60)) || 'unknown AI';
// Keeping count must never stop an application, so a full disk or a busy file is let go.
const quietly = (fn) => { try { return fn(); } catch { return undefined; } };

// One try at one job. Until begin() it does nothing.
export class Try {
  begin({ url, ai, alone }) {
    this.rec = { id: crypto.randomUUID(), key: jobKey(url), url, site: siteOf(url), ai: aiName((typeof ai === 'function' ? ai() : ai) || ''), ...(alone ? { alone: true } : {}), started: Date.now(), needed: [], corrected: [], failed: [], blank: [] };
    this.save();
  }
  save() {
    if (!this.rec) return;
    const now = JSON.stringify(this.rec); if (now === this.saved) return;
    this.saved = now;
    quietly(() => change(FILE, [], (all) => {
      const mine = all.find((r) => r.id === this.rec.id);
      if (mine) Object.assign(mine, { ...this.rec, seen: Date.now() }); else all.push({ ...this.rec, seen: Date.now() });
      all.splice(0, Math.max(0, all.length - KEEP));
    }));
  }
  // What the page looks like now, each time the AI is shown one.
  see(s, { job, why, failed = [], last } = {}) {
    if (!this.rec) return;
    const r = this.rec; const at = s.kind === 'form' || s.kind === 'login' ? siteOf(s.url) : '';
    if (at) r.site = at;
    if (job) r.job = clip(job);
    r.stop = { login: { what: 'sign-in', why: clip(why) }, captcha: { what: 'CAPTCHA' }, closed: { what: 'closed' }, already_applied: { what: 'already applied' }, unknown: { what: 'form not found' }, job: { what: 'form not found' } }[s.kind];
    const wants = s.kind === 'login' ? 'sign-in' : s.kind === 'captcha' || (last && s.captcha) ? 'CAPTCHA' : '';
    if (wants && wants !== this.wants) this.need(wants);
    this.wants = wants;
    const page = clip(s.step, 80);
    if (last || s.kind === 'review') { r.last_page_at ||= Date.now(); r.blank = s.fields.filter((f) => f.required && !f.value).map((f) => clip(f.id)); } else if (page !== r.page) r.blank = [];
    r.page = page; r.failed = failed.map((x) => clip(x)); r.errors = s.errors.length;
    this.save();
  }
  filled({ still_needed = [], failed = [], answered = 0 }) {
    if (!this.rec) return;
    if (answered) this.need('question', answered);
    this.rec.blank = still_needed.map((x) => clip(x)); this.rec.failed = failed.map((x) => clip(x));
    this.save();
  }
  // Questions answered one after another are one interruption.
  need(what, n = 1) {
    const l = this.rec.needed; const same = what === 'question' && l.at(-1)?.what === what;
    if (same) l.at(-1).n += n; else l.push({ what, n, at: Date.now() });
  }
  // Something OpenSubmit filled in was changed by the person. A second change to the same box is still one mistake.
  corrected(step, f, by, was, now) {
    if (!this.rec) return;
    const page = clip(step, 80); const question = clip(f.id); const words = isPersonal(f) ? {} : { was: clip(was), now: clip(now) };
    const same = this.rec.corrected.find((c) => c.page === page && c.question === question);
    if (same) Object.assign(same, words, { was: same.was }); else this.rec.corrected.push({ page, question, by, ...words });
    this.save();
  }
  stopped(what, why) { if (this.rec) { this.rec.stop = { what, why: clip(why, 500) }; this.save(); } }
}

// Said from outside the try: by a run whose AI stopped, or when a job is closed off.
export const noteEnd = (key, more) => quietly(() => change(FILE, [], (all) => { const r = all.findLast((x) => x.key === key); if (r) Object.assign(r, more); }));
// The person found a wrong answer afterwards.
export const noteWrong = (key, question, was, now) => quietly(() => change(FILE, [], (all) => {
  const r = all.findLast((x) => x.key === key);
  if (r && !r.corrected.some((c) => norm(c.question) === norm(question))) r.corrected.push({ page: '', question: clip(question), by: 'your AI', was: clip(was), now: clip(now), later: true });
}));

const EMPTY = /^(It could not be finished without you\.|The form could not be opened\.)$/;
function ending(last, app) {
  const at = (s) => Date.parse(app?.[`${s}_at`]) || 0;
  if (app?.status === 'submitted') return { outcome: 'sent' };
  if (app?.status === 'unclear') return { outcome: 'maybe sent', reason: 'no confirmation', why: 'Submit was pressed, but no confirmation showed up.' };
  if (last.result === 'skipped') return { outcome: 'passed over', why: last.note };
  const stop = last.stop; const names = (l) => l.slice(0, 5).join(', ') + (l.length > 5 ? ` and ${l.length - 5} more` : '');
  if (['closed', 'already applied'].includes(stop?.what) || last.result === 'closed') return { outcome: 'passed over', why: stop?.what === 'already applied' ? 'You had already applied.' : 'The job is closed.' };
  if (app?.status === 'ready' && at('ready') >= last.started) {
    const held = app.events?.findLast((e) => e.what === 'stopped before submit' && Date.parse(e.at) >= last.started);
    const why = [held?.detail].flat().filter((x) => x && !/^auto-submit is off/.test(x)).join('; ');
    return { outcome: 'filled in', ...(why ? { why } : {}) };
  }
  const note = last.note && !EMPTY.test(last.note) ? last.note : '';
  const page = last.page ? ` on "${last.page}"` : '';
  const [reason, why] = app?.status === 'refused' && at('refused') >= last.started ? ['not accepted by the site', 'The site did not accept it.']
    : last.ai_stopped ? ['the AI stopped', last.ai_stopped]
      : stop ? [stop.what, stop.why || { 'sign-in': 'It needed you to sign in.', CAPTCHA: 'There was a CAPTCHA.', 'form not found': 'It did not find the form.' }[stop.what] || '']
        : last.failed.length ? ['a box it could not fill', `Could not fill${page}: ${names(last.failed)}.`]
          : last.blank.length ? ['a question left blank', `Left blank${page}: ${names(last.blank)}.`]
            : last.errors ? ['an error on the site', `The site showed an error${page}.`] : ['no clear reason', `It stopped${page || ' early'}.`];
  return { outcome: 'not finished', reason, why: note && note !== why ? `${why} ${note}`.trim() : why };
}

// One line for each application, even if it took several tries. Newest first.
export function results() {
  const apps = new Map(); for (const a of everyApplication().reverse()) for (const k of [a.key, ...(a.also || [])]) apps.set(k, a);
  const by = new Map();
  for (const r of read(FILE, [])) { const k = apps.get(r.key)?.key || r.key; by.set(k, [...(by.get(k) || []), r]); }
  return [...by].map(([key, tries]) => {
    const last = tries.at(-1); const app = apps.get(key); const answers = {};
    for (const f of Object.values(app?.pages || {}).flat()) if (f.answer) answers[f.answered_by] = (answers[f.answered_by] || 0) + 1;
    return {
      key, job: app?.job || last.job || last.url, url: last.url, site: last.site, ai: last.ai, started: tries[0].started, last_try: last.started, tries: tries.length, ...ending(last, app),
      minutes: Math.max(0, tries.reduce((n, r) => n + ((r.last_page_at || r.seen || r.started) - r.started), 0) / 60000),
      needed: tries.flatMap((r) => r.needed.map(({ what, n }) => ({ what, n }))), corrected: tries.flatMap((r) => r.corrected), answers,
    };
  }).sort((a, b) => b.last_try - a.last_try);
}

const tally = (list) => list.reduce((o, x) => ({ ...o, [x]: (o[x] || 0) + 1 }), {});
const most = (o) => Object.entries(o).sort((a, b) => b[1] - a[1]);
const middle = (l) => { const s = [...l].sort((a, b) => a - b); return s.length ? (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2 : null; };
const row = (l) => ({ tried: l.length, filled: l.filter((r) => ['sent', 'maybe sent', 'filled in'].includes(r.outcome)).length, sent: l.filter((r) => r.outcome === 'sent').length, corrected: l.reduce((n, r) => n + r.corrected.length, 0), needed_you: l.reduce((n, r) => n + r.needed.length, 0) });
export function summary(all = results()) {
  const list = all.filter((r) => r.outcome !== 'passed over'); const split = (k) => Object.fromEntries(most(tally(list.map((r) => r[k]))).map(([v]) => [v, row(list.filter((r) => r[k] === v))]));
  const answers = {}; for (const r of list) for (const [by, n] of Object.entries(r.answers)) answers[by] = (answers[by] || 0) + n;
  return { ...row(list), passed_over: all.length - list.length, waiting_for_submit: list.filter((r) => r.outcome === 'filled in').length, maybe_sent: list.filter((r) => r.outcome === 'maybe sent').length, not_finished: list.filter((r) => r.outcome === 'not finished').length,
    minutes_to_fill: middle(list.filter((r) => ['sent', 'maybe sent', 'filled in'].includes(r.outcome)).map((r) => r.minutes)),
    needed_for: tally(list.flatMap((r) => r.needed.map((x) => x.what))), stopped_by: tally(list.map((r) => r.reason).filter(Boolean)), answers, by_site: split('site'), by_ai: split('ai') };
}

const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const ask = { 'sign-in': ['sign-in'], CAPTCHA: ['CAPTCHA'], question: ['round of questions', 'rounds of questions'] };
export const minutes = (m) => (m < 1 ? 'less than a minute' : count(Math.round(m), 'minute'));
// The summary in plain sentences, for the terminal and the tracker page.
export function sentences(s = summary()) {
  if (!s.tried && !s.passed_over) return [];
  const list = (o) => most(o).map(([k, n]) => `${n} ${k}`).join(', ');
  const from = (re) => Object.entries(s.answers).filter(([k]) => re.test(k)).reduce((n, [, x]) => n + x, 0);
  return [
    `${count(s.tried, 'application')} tried: ${[`${s.sent} sent`, `${s.waiting_for_submit} filled in and not sent`, ...(s.maybe_sent ? [`${s.maybe_sent} maybe sent`] : []), `${s.not_finished} not finished`].join(', ')}.${s.passed_over ? ` ${s.passed_over} more passed over or already closed.` : ''}`,
    s.minutes_to_fill === null ? '' : `Filling one in usually took ${minutes(s.minutes_to_fill)}, with any time it waited for you.`,
    `Corrected answers: ${s.corrected}${from(/^your AI/) ? `. Filled in: ${from(/^your AI/)} by your AI, ${from(/^your profile/)} from your profile` : ''}.`,
    s.needed_you ? `It needed you ${count(s.needed_you, 'time')}: ${most(s.needed_for).map(([k, n]) => count(n, ...(ask[k] || [k]))).join(', ')}.` : s.tried ? 'It never needed you along the way.' : '',
    Object.keys(s.stopped_by).length ? `What stopped the others: ${list(s.stopped_by)}.` : '',
  ].filter(Boolean);
}
// How one application went.
export function story(r) {
  return [
    `${r.outcome[0].toUpperCase()}${r.outcome.slice(1)}, on ${r.site} with ${r.ai}, in ${minutes(r.minutes)}${r.tries > 1 ? ` over ${r.tries} tries` : ''}.${r.why ? ` ${r.why}` : ''}`,
    r.needed.length ? `Needed you for: ${most(tally(r.needed.map((x) => x.what))).map(([k, n]) => count(n, ...(ask[k] || [k]))).join(', ')}.` : '',
    ...r.corrected.map((c) => `Corrected "${c.question}"${c.was !== undefined ? `: from "${c.was}" to ${c.now ? `"${c.now}"` : 'blank'}` : ''}.`),
  ].filter(Boolean);
}
export const resultFor = (keys) => results().find((r) => keys.includes(r.key));

export function resultsCommand(say, args = []) {
  const all = results();
  if (args.includes('--json')) return say({ summary: summary(all), applications: all });
  if (!all.length) return say('Nothing yet. Every application from now on is counted here.');
  const s = summary(all); say(sentences(s).join('\n'));
  for (const [name, rows] of [['Job site', s.by_site], ['AI', s.by_ai]]) {
    const w = Math.max(name.length, ...Object.keys(rows).map((k) => k.length)) + 2; if (!s.tried) break;
    say(`\n${name.padEnd(w)}Tried  Filled  Sent  Corrected  Needed you`);
    for (const [k, r] of Object.entries(rows)) say(`${k.padEnd(w)}${String(r.tried).padEnd(7)}${String(r.filled).padEnd(8)}${String(r.sent).padEnd(6)}${String(r.corrected).padEnd(11)}${r.needed_you}`);
  }
  const show = args.includes('--all') ? all : all.slice(0, 10);
  for (const r of show) say(`\n${new Date(r.last_try).toLocaleDateString('en-CA')}  ${r.job}\n  ${story(r).join('\n  ')}`);
  if (show.length < all.length) say(`\n${all.length - show.length} older ones: opensubmit results --all`);
}
