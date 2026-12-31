// Remembers what worked on a site, so the next application there needs less help from the AI.
// It keeps fingerprints of button and question names, never the words, and never an answer. So nothing a page says can be
// saved here and read back to an AI later. A fingerprint is only ever compared with what is on the page now,
// and every step still goes through act() with all of its checks.
import crypto from 'node:crypto';
import { act, look, isChip } from './guide.js';
import { change, read } from './jobs/files.js';
import { confirmedAnswer } from './answers.js';
import { factFor } from './facts.js';
import { isPersonal, needsPerson, norm } from './rules.js';
import { pickPlace } from './sites/index.js';
import { standingAnswer } from './standing.js';

const FILE = 'learned.json'; // { host: { route: [{ kind, name }], misses, how: { question: 'chips' | 'open' | 'type' }, next, at } }
const print = (s) => crypto.createHash('sha256').update(String(s ?? '').normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim()).digest('hex').slice(0, 20);
// "Apply for Test Engineer" is the same button on the next job.
const named = (name, job) => print(job && job.length > 3 ? String(name).toLowerCase().replaceAll(job.toLowerCase(), '#') : name);
const site = (host) => { const all = read(FILE, {}); return Object.hasOwn(all, host) ? all[host] : {}; };
const save = (host, fn) => change(FILE, {}, (all) => {
  if (!Object.hasOwn(all, host)) all[host] = {};
  fn(all[host]); all[host].at = Date.now();
  const old = Object.keys(all).sort((a, b) => all[a].at - all[b].at); // keeps the 500 sites used last
  for (const h of old.slice(0, Math.max(0, old.length - 500))) delete all[h];
});

export function learnRoute(h) {
  const steps = h.trail || []; h.trail = null;
  if (!steps.length || steps.length > 8) return;
  save(steps[0].host, (s) => { s.route = steps.map((t) => ({ kind: t.kind, name: named(t.name, h.job) })); s.misses = 0; });
}
export const learnHow = (host, question, way) => save(host, (s) => { s.how = { ...Object.fromEntries(Object.entries(s.how || {}).slice(-99)), [print(question)]: way }; });
export const learnNext = (host, name) => save(host, (s) => { s.next = print(name); });

const hostOf = (h) => { try { return new URL(h.page.url()).host; } catch { return ''; } };

// Opens a job, and walks the way to the form that worked last time. If the site changed, the AI carries on from there.
export async function openJob(h, url) {
  let v = await h.open(url);
  if (!['unknown', 'job'].includes(v.state)) return v;
  const host = hostOf(h); const { route } = site(host);
  if (!route) return v;
  for (const step of route) {
    const l = await look(h);
    if (l.state === 'form') break;
    const t = l.things && h.seen.list.find((x) => x.kind === step.kind && named(x.name, h.job) === step.name);
    if (!t) break;
    const r = await act(h, { n: t.n });
    if (!r.done) { if (r.state) return r; break; } // somewhere it should not go, or a sign-in
    if (r.questions && r.state !== 'form') return r;
  }
  v = await h.questions();
  if (v.state === 'form') { h.log?.event('took the way that worked before'); return v; }
  save(host, (s) => { s.misses = (s.misses || 0) + 1; if (s.misses > 1) { delete s.route; delete s.misses; } });
  return v;
}

// A plain question over a row of buttons to choose from. Clear enough to list on a site nobody has seen before.
const CLEAR = (t) => /[?*]$/.test(t.about) || (t.peers.length === 2 && t.peers.every((p) => /^(yes|no)$/i.test(p)));
// The home-made controls on this page as ordinary questions: rows of buttons, and what an AI worked out before.
async function known(h) {
  const { how = {} } = site(hostOf(h));
  const s = await h.scan({ things: true });
  h.seen = null; // the numbers from the last look no longer count
  if (!s?.things || s.kind !== 'form') return [];
  const out = new Map();
  for (const t of s.things) {
    if (t.question || !t.about || out.has(t.about)) continue;
    const way = how[print(t.about)] || (isChip(t) && CLEAR(t) && 'chips');
    if (way === 'chips' && isChip(t)) {
      const on = s.things.filter((x) => x.about === t.about && x.on && t.peers.includes(x.name)).map((x) => x.name);
      out.set(t.about, { id: t.about, type: 'choice', options: t.peers, value: on.join('; '), section: t.section, required: t.required });
    } else if (way === 'open' && t.opens) out.set(t.about, { id: t.about, type: 'dropdown', value: h.byHand[t.about]?.value || '', section: t.section, required: t.required });
  }
  return [...out.values()].map((q) => ({ ...q, label: q.id }));
}
export async function withLearned(h, v) {
  if (v.state !== 'form' || !v.questions) return v;
  const more = await known(h);
  if (!more.length) return v;
  return { ...v, questions: [...v.questions, ...more.map((q) => ({
    id: q.id, type: q.type, ...(q.required ? { required: true } : {}), ...(q.value ? { value: isPersonal(q) ? '[answered]' : q.value } : {}), ...(q.options ? { options: q.options } : {}), ...(needsPerson(q) ? { ask_user: true } : {}),
  }))] };
}

// Does by code what the AI did last time: click the choice, open the list and pick, or type and take the suggestion.
async function doIt(h, id, value, way, user_said) {
  const l = await look(h);
  if (!l.things) return { ok: false, why: 'the page needs the user' };
  const list = () => h.seen.list; const one = (all) => (all.length === 1 ? all[0] : null);
  const same = (x) => norm(x.name) === norm(value);
  let r;
  if (way === 'chips') {
    const t = one(list().filter((x) => x.about === id && isChip(x) && same(x)));
    if (!t) return { ok: false, why: 'not one of the options', options: list().find((x) => x.about === id && isChip(x))?.peers };
    r = await act(h, { n: t.n, user_said });
  } else {
    const box = one(list().filter((x) => (x.question === id || (!x.question && x.about === id)) && (way === 'type' ? x.kind === 'box' : x.opens)));
    if (!box) return { ok: false, why: 'the control is not there any more' };
    r = await act(h, { n: box.n, user_said, ...(way === 'type' ? { text: way === 'type' && /location|city/i.test(id) ? String(value).split(',')[0] : String(value) } : {}) });
    if (!r.done) return { ok: false, why: r.why, ask: r.ask_user };
    const choices = list().filter((x) => (way === 'type' ? h.fresh?.names.has(x.name) : x.popup));
    const place = pickPlace(id, value, choices.map((x) => x.name));
    const t = one(choices.filter(same)) || one(choices.filter((x) => x.name === place));
    if (!t) return { ok: false, why: 'not on this site\'s list', options: choices.map((x) => x.name).slice(0, 20) };
    r = await act(h, { n: t.n, user_said });
  }
  if (!r.done) return { ok: false, why: r.why, ask: r.ask_user };
  return !h.trouble[id] && (h.byHand[id] ? h.byHand[id].sure : id in h.wanted) ? { ok: true } : { ok: false, why: 'it could not be read back' };
}

export async function fillLearned(h, answers, said = []) {
  const { how = {} } = site(hostOf(h)); const rows = new Set((await known(h)).filter((q) => q.type === 'choice').map((q) => q.id));
  const way = (id) => how[print(id)] || (rows.has(id) && 'chips');
  const s = await h.scan(); const listed = new Set((s?.fields || []).map((f) => f.id));
  const mine = Object.entries(answers).filter(([id, v]) => !listed.has(id) && way(id) && v !== '' && v != null);
  const out = await h.fill(Object.fromEntries(Object.entries(answers).filter(([id]) => !mine.some(([m]) => m === id))), { confirmed: said });
  if (out.state) return out;
  // Boxes the usual way could not fill, where the AI found another way last time.
  // A box that went blank again may only take a suggestion, so that is tried next, also on a new site.
  const took = (p) => way(p.id) || (p.page_says === '(blank)' && 'type');
  const typed = new Set();
  for (const p of out.problems) if (p.id in answers && !way(p.id) && took(p) && typeof answers[p.id] === 'string') { typed.add(p.id); mine.push([p.id, answers[p.id]]); } else if (p.id in answers && way(p.id) && way(p.id) !== 'chips' && !Array.isArray(answers[p.id])) mine.push([p.id, answers[p.id]]);
  for (const [id, v] of mine) {
    let r = { ok: true };
    for (const x of [].concat(v)) { r = await doIt(h, id, x, way(id) || (typed.has(id) && 'type'), said.includes(id)); if (!r.ok) break; }
    if (r.ok) { out.problems = out.problems.filter((p) => p.id !== id); if (!out.filled.includes(id)) out.filled.push(id); } else if (r.ask) { out.problems = out.problems.filter((p) => p.id !== id); if (!out.ask_user.includes(id)) out.ask_user.push(id); } else if (!out.problems.some((p) => p.id === id)) out.problems.push({ id, why: r.why, ...(r.options ? { options: r.options } : {}) });
  }
  if (!out.problems.length) delete out.next_try;
  if (mine.length) { const now = await h.scan(); if (now) out.still_needed = now.fields.filter((f) => f.required && !f.value).map((f) => f.id); }
  return out;
}

export async function autofillLearned(h) {
  const out = await h.autofill();
  if (!out.filled || out.state) return out;
  const add = (r) => { out.filled = [...new Set([...out.filled, ...r.filled])]; out.problems = [...out.problems, ...r.problems]; if (r.still_needed) out.still_needed = r.still_needed; };
  // Boxes the profile's answer didn't stick in, where the AI found another way last time.
  const { how = {} } = site(hostOf(h));
  for (const p of [...out.problems]) {
    const way = typeof p.wanted === 'string' && p.wanted !== '[personal]' && (how[print(p.id)] || (p.page_says === '(blank)' && 'type'));
    if (!way || way === 'chips' || !(await doIt(h, p.id, p.wanted, way, false)).ok) continue;
    h.who[p.id] = 'your profile'; out.filled.push(p.id); out.problems = out.problems.filter((x) => x !== p); out.still_needed = out.still_needed?.filter((x) => x !== p.id);
  }
  // What the person was asked once, word for word, and answers they confirmed.
  const s = await h.scan();
  const again = Object.fromEntries((s?.fields || []).filter((f) => !f.value && !needsPerson(f) && !h.trouble[f.id]).map((f) => [f.id, factFor(f.label) ?? confirmedAnswer(f)]).filter(([, v]) => v !== undefined));
  if (Object.keys(again).length) add(await h.fill(again, { by: 'you, saved earlier' }));
  for (const q of await known(h)) {
    const v = !q.value && needsPerson(q) && q.options ? standingAnswer(q) : undefined;
    if (v === undefined) continue;
    const r = await doIt(h, q.id, v, 'chips', false); // act() looks the answer up again itself
    if (r.ok) out.filled.push(q.id);
  }
  if (!out.problems.length) delete out.next_try;
  return out;
}

export async function nextLearned(h) {
  const { next } = site(hostOf(h));
  if (next) {
    const l = await look(h);
    const t = l.state === 'form' && h.seen.list.filter((x) => x.plain && print(x.name) === next);
    if (t?.length === 1) { const r = await act(h, { n: t[0].n }); if (r.done && r.questions) { const { done, ...v } = r; return v; } }
  }
  return h.next();
}
