// What happened to each application after it was sent, and what is waiting for the person.
// This has its own file: the harness rewrites application.json from memory while it works, so a change made there could be lost.
import fs from 'node:fs';
import path from 'node:path';
import { jobKey, listApplications } from '../store.js';
import { at as jobsFile, change, read } from '../jobs/files.js';
import { cleanUrl } from '../safety.js';
import { resultFor, story } from '../results.js';

const STATES = JSON.parse(fs.readFileSync(new URL('../vendor/career-ops/templates/states.json', import.meta.url), 'utf8'));
const FILE = 'tracker.json';
// career-ops' own statuses, so its reply reader and other tools speak the same words. Its other ones are for jobs not applied to yet.
export const STATUSES = ['applied', 'responded', 'assessment', 'interview', 'offer', 'hired', 'rejected', 'timeout', 'discarded'];
const SENT = new Set(STATUSES.filter((s) => s !== 'discarded'));
const WORDS = { ghosted: 'timeout', 'no reply': 'timeout', withdrawn: 'discarded', interviewing: 'interview' };
const statusFrom = (v) => { const w = String(v ?? '').trim().toLowerCase(); const id = WORDS[w] || STATES.find((s) => s.id === w || s.aliases.includes(w))?.id; return STATUSES.includes(id) ? id : null; };
const QUIET = 60 * 864e5; // career-ops' cutoff too: applied and nothing heard for this long shows as "no reply"
const NEEDS = new Set(['needs_user', 'waiting']); // waiting: for an answer to a question
const FROM_LOG = { started: 'unfinished', ready: 'ready', unclear: 'unclear', refused: 'refused', submitted: 'applied' };

const keysOf = (r) => [r.key, ...(r.also || [])];
const entryOf = (all, r) => { const k = keysOf(r).find((x) => all[x]?.status) || keysOf(r).find((x) => all[x]); return k ? all[k] : null; };
const addedByHand = (all, apps) => { const known = new Set(apps.flatMap(keysOf)); return Object.entries(all).filter(([k, e]) => e.added && !known.has(k)); };

// The log, plus what the person said. Someone who pressed Submit themselves, or applied elsewhere, must not have it sent again.
export function everyApplication() {
  const all = read(FILE, {}); const apps = listApplications();
  return [
    ...apps.map((r) => (SENT.has(entryOf(all, r)?.status) ? { ...r, status: 'submitted' } : r)),
    ...addedByHand(all, apps).map(([key, e]) => ({ key, job: e.title, company: e.company, url: e.url, started: new Date(e.at).toISOString(), status: SENT.has(e.status) ? 'submitted' : 'withdrawn', pages: {}, events: [], dir: jobsFile(FILE) })),
  ];
}

const json = (p) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } };
const time = (v) => { const t = typeof v === 'number' ? v : Date.parse(v); return Number.isFinite(t) ? t : null; };
const link = (u) => { try { return /^https?:$/.test(new URL(u).protocol) ? u : ''; } catch { return ''; } };
// Job links on the big systems name the employer. Anywhere else the site's own address is the best there is.
const fromLink = (u) => {
  try {
    const { hostname: h, pathname: p } = new URL(u); const first = decodeURIComponent(p.split('/')[1] || '');
    if (/(^|\.)(greenhouse\.io|lever\.co|ashbyhq\.com|smartrecruiters\.com|workable\.com)$/.test(h)) return /^(embed|jobs?|j)?$/.test(first) ? '' : first;
    return /\.myworkday(jobs|site)\.com$/.test(h) ? h.split('.')[0] : h.replace(/^www\./, '');
  } catch { return ''; }
};

function waitingFor(status, r, q) {
  const stop = r.events?.at(-1)?.what === 'stopped before submit' ? [r.events.at(-1).detail].flat().filter(Boolean).join('; ') : '';
  if (status === 'unclear') return 'Submit was pressed, but no confirmation showed up. Look for an email from them, then set the status here. It will not be sent again.';
  if (status === 'refused') return 'The site did not accept it. Open the job and look at what it says.';
  if (status === 'ready') return `Filled in, not sent.${stop ? ` It stopped because: ${stop}.` : ''} Ask your AI to open it again, check it, then press Submit in Chrome.`;
  if (status === 'unfinished' && (NEEDS.has(q?.state) || stop)) return `It needs you before it can go on. ${q?.note || stop}`.trim();
  return null;
}

function view(r, e, q, now) {
  const base = r.dir ? FROM_LOG[r.status] || 'unfinished' : 'applied';
  let status = e?.status || base; let since = time(e?.status && e.at) || time(r[`${r.status}_at`]) || time(r.started);
  if (!e?.status && base === 'unfinished' && ['skipped', 'closed'].includes(q?.state)) status = 'not_applied';
  const quiet = status === 'applied' && since && now - since > QUIET;
  if (quiet) status = 'timeout';
  const waiting = waitingFor(status, r, q);
  return {
    id: r.dir ? path.basename(r.dir) : r.id, title: r.job || 'Job', url: link(r.url), status, since,
    company: e?.company || q?.company || (r.dir && json(path.join(r.dir, 'job-post.json'))?.company) || fromLink(r.url),
    set_by: e?.status ? e.by : quiet ? 'nothing heard for 60 days' : r.dir ? 'the log' : '',
    ...(q?.score != null ? { score: q.score } : {}), ...(e?.note ? { note: e.note } : {}), ...(!r.dir && e?.added ? { added_by_hand: true } : {}), ...(waiting ? { waiting } : {}),
  };
}

function load(now = Date.now()) {
  const all = read(FILE, {}); const queue = read('queue.json', {}); const apps = listApplications();
  const byKey = new Map(Object.values(queue).map((q) => [q.key, q]));
  const rows = apps.map((r) => ({ r, key: r.key, keys: keysOf(r), e: entryOf(all, r), q: keysOf(r).map((k) => byKey.get(k)).find(Boolean) }));
  addedByHand(all, apps).forEach(([key, e]) => rows.push({ r: { id: `added:${key}`, key, job: e.title, url: e.url }, key, keys: [key], e, q: byKey.get(key) }));
  // A job that stopped before a form ever opened has no log of its own, but it may still need the person.
  const known = new Set(rows.flatMap((x) => x.keys));
  for (const q of Object.values(queue)) if (NEEDS.has(q.state) && !known.has(q.key)) rows.push({ r: { id: `waiting:${q.key}`, key: q.key, job: q.title, url: q.url, started: q.at }, key: q.key, keys: [q.key], e: all[q.key], q, unopened: true });
  return rows.map((x) => {
    const v = view(x.r, x.e, x.q, now);
    if (x.unopened && !x.e?.status) Object.assign(v, { status: 'unfinished', set_by: 'the log', waiting: `It needs you before it can go on. ${x.q.note || ''}`.trim() });
    return { ...x, v };
  });
}

export const list = (now) => load(now).map((x) => x.v).sort((a, b) => (b.since || 0) - (a.since || 0));
// Written by the ask-and-remember part and by scheduled runs. Either file may not exist yet.
export const questions = () => Object.entries(read('questions.json', {})).filter(([, q]) => q && !q.answered_at && q.question)
  .map(([id, q]) => ({ id, question: String(q.question), once: !!q.once, why: q.why ? String(q.why) : '', options: (q.options || []).map(String), jobs: (q.jobs || []).map((j) => [j.title, j.company].filter(Boolean).join(', ')) }));
export const runs = () => { const r = read('runs.json', []); return (Array.isArray(r) ? r : []).slice(-10).reverse().map((x) => ({ started: time(x.started), ended: time(x.ended), state: String(x.state || ''), found: Number(x.found) || 0, sent: (x.sent || []).length, waiting: (x.waiting || []).length, message: String(x.message || '') })); };

const PICTURES = ['before-submit.png', 'after-submit.png'];
function filesOf(r) {
  if (!r.dir) return [];
  const docs = Object.entries(r.documents || {}).filter(([, d]) => d?.file).map(([kind, d]) => ({ name: path.basename(d.file), kind: kind.replace(/_/g, ' ') }));
  return [...docs, ...PICTURES.map((name) => ({ name, kind: 'picture' }))].filter((f) => { try { return fs.lstatSync(path.join(r.dir, f.name)).isFile(); } catch { return false; } });
}
export function details(id) {
  const x = load().find((y) => y.v.id === id); if (!x) return null;
  const { r, e, v } = x;
  const went = resultFor(x.keys);
  return { ...v, went: went ? story(went) : [], history: [...(e?.history || [])].reverse(), folder: r.dir || '', files: filesOf(r),
    pages: Object.entries(r.pages || {}).map(([name, fields]) => ({ name, fields })),
    events: (r.events || []).map((y) => ({ at: y.at, what: y.what, detail: [y.detail].flat().filter(Boolean).join('; ') })) };
}
// Only files that belong to the application can be read, whatever name is asked for.
export function fileOf(id, name) {
  const x = load().find((y) => y.v.id === id); const f = x && filesOf(x.r).find((y) => y.name === name);
  return f ? path.join(x.r.dir, f.name) : null;
}

const clip = (s, n) => String(s ?? '').trim().slice(0, n);
const keyFor = (ref) => { try { return jobKey(ref); } catch { return null; } };

// status: one of STATUSES, or 'undo' to go back to what the log says. by: who said so ('you', 'your AI', later 'an email').
export function setStatus(ref, { status: said, note, by = 'you', user_said = true } = {}) {
  const status = said === undefined || said === 'undo' ? said : statusFrom(said);
  const k = keyFor(ref); const x = load().find((y) => y.v.id === ref || (k && y.keys.includes(k)));
  if (!x) return { saved: false, message: 'No such application. To add one that was sent without OpenSubmit, give its link and title.' };
  if (status === null) return { saved: false, message: `The status can be ${STATUSES.join(', ')} or undo.` };
  const sent = x.r.status === 'submitted' || SENT.has(x.e?.status);
  if (status && !sent && !user_said) return { saved: false, message: 'The log does not show this one as sent, so only the user can say what happened to it. Ask them, then call this again with user_said: true.' };
  change(FILE, {}, (all) => {
    const key = x.keys.find((y) => all[y]?.status) || x.keys.find((y) => all[y]) || x.key;
    if (status === 'undo' && all[key]?.added && !x.r.dir) { delete all[key]; return; }
    const e = (all[key] ||= {});
    if (status) {
      (e.history ||= []).push({ at: Date.now(), status, by });
      if (status === 'undo') { delete e.status; delete e.by; delete e.at; } else Object.assign(e, { status, by, at: Date.now() });
    }
    if (note !== undefined) { if (clip(note, 2000)) e.note = clip(note, 2000); else delete e.note; }
  });
  return { saved: true, application: load().find((y) => y.keys.includes(x.key))?.v || null };
}

// An application the person sent themselves, so everything is in one place and it is never sent twice.
export function addApplication({ url, title, company, status: said = 'applied', on, by = 'you' }) {
  if (!link(url)) return { saved: false, message: 'Give the full link to the job, starting with https://' };
  if (!clip(title, 200)) return { saved: false, message: 'Give the job title.' };
  const status = statusFrom(said);
  if (!status) return { saved: false, message: `The status can be ${STATUSES.join(', ')}.` };
  const at = on ? Date.parse(`${on}T12:00:00`) : Date.now();
  if (!Number.isFinite(at) || at > Date.now() + 864e5) return { saved: false, message: 'Give the date as YYYY-MM-DD, not in the future.' };
  const clean = cleanUrl(url); const key = jobKey(clean);
  if (load().some((x) => x.keys.includes(key))) return { saved: false, message: 'This job is already on the list. Change its status there.' };
  change(FILE, {}, (all) => { all[key] = { added: true, title: clip(title, 200), company: clip(company, 100), url: clean, status, by, at, history: [{ at, status, by }] }; });
  return { saved: true, application: load().find((x) => x.keys.includes(key)).v };
}
