// Answers to ordinary questions, kept so nobody is asked twice. Two kinds, never mixed: what the person confirmed, which is used
// again, and what the AI worked out by itself, which waits here until the person says it is right. A guess is never handed to a later job.
import crypto from 'node:crypto';
import { ONE_COMPANY } from './facts.js';
import { change, read } from './jobs/files.js';
import { isPersonal, needsPerson, norm } from './rules.js';
import { noteWrong } from './results.js';
import { isSecret } from './store.js';

const FILE = '../answers.json'; // { question: { question, answer, state: 'yes' | 'check' | 'no', job, key, at } }
// Only true for one company, such as "Have you worked here before?".
const ONE_JOB = /\b(here|us|our|this (job|role|position|company|team|opening|opportunity))\b|\b(worked|employed|interviewed|applied)\b.*\b(at|by|for|with|before|previously)\b|\bwhy\b.*\b(want|interested|join|work|apply)|cover letter/i;
// Means something else on every form.
const VAGUE = /^(please )?(explain|describe|specify|comments?|details?|other|date|from|to|start date|end date|title|company|name|location|description|summary|message|answer|reason|additional information|yes|no|select one|please select)\W*$|^if (yes|no|so|not|other|applicable|you)\b/i;
const usable = (f) => !(needsPerson(f) || isPersonal(f) || isSecret(f) || ['file', 'checkbox'].includes(f.type) || /experience|employment|education/i.test(f.section || '') || ONE_JOB.test(f.label) || ONE_COMPANY.test(f.label) || VAGUE.test(f.label.trim()) || !norm(f.label));
// Older versions kept only the answer, and not who gave it. So those count as not confirmed.
const entry = (k, v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : { question: k, answer: v, state: 'check' });
const get = (all, k) => (Object.hasOwn(all, k) ? entry(k, all[k]) : null);
const idOf = (k) => crypto.createHash('sha1').update(k).digest('hex').slice(0, 8);
const same = (a, b) => norm([].concat(a).join('; ')) === norm([].concat(b).join('; '));

export function confirmedAnswer(f) {
  if (!usable(f)) return undefined;
  const e = get(read(FILE, {}), norm(f.label));
  return e?.state === 'yes' ? e.answer : undefined;
}
// confirmed: the person gave it. fixed: they changed it in Chrome, so what was kept is wrong, but a page can also change a box by itself, so it is still checked.
export function rememberAnswer(f, answer, { confirmed = false, fixed = false, job = '', key = '' } = {}) {
  if (!usable(f) || answer === '' || answer == null) return;
  const k = norm(f.label); const old = get(read(FILE, {}), k);
  if (!confirmed && (old?.state === 'no' || (old?.state === 'yes' && !fixed) || (old && same(old.answer, answer)))) return;
  if (confirmed && old?.state === 'yes' && same(old.answer, answer)) return;
  change(FILE, {}, (all) => { all[k] = { question: f.label, answer, state: confirmed ? 'yes' : 'check', job, key, at: Date.now() }; });
}
const all = (state) => { const a = read(FILE, {}); return Object.keys(a).map((k) => ({ k, ...get(a, k) })).filter((e) => e.state === state && usable({ label: e.question, type: 'text' })); };
export const toCheck = () => all('check').sort((a, b) => (b.at || 0) - (a.at || 0)).map((e) => ({ id: idOf(e.k), question: e.question, answer: [].concat(e.answer).join('; '), job: e.job || '' }));
export const reused = () => all('yes').map((e) => ({ question: e.question, answer: [].concat(e.answer).join('; ') }));
export const forgetAnswer = (question) => change(FILE, {}, (a) => { const k = norm(question); const had = get(a, k)?.state === 'yes'; if (had) delete a[k]; return had; });

// The person's own decision, on the tracker page. The AI has no way to call this. was: the answer they were looking at.
export function decide(id, { ok, answer, was }) {
  let wrong; const saved = change(FILE, {}, (a) => {
    const k = Object.keys(a).find((x) => idOf(x) === id); const e = k && get(a, k);
    if (e?.state !== 'check' || (was !== undefined && !same(e.answer, was))) return false;
    const text = String(answer ?? '').trim().slice(0, 5000);
    if (ok && text && !same(text, e.answer)) { wrong = { ...e, now: text }; e.answer = Array.isArray(e.answer) ? text.split(/\s*;\s*/).filter(Boolean) : text; }
    a[k] = { ...e, state: ok ? 'yes' : 'no', at: Date.now() };
    return true;
  });
  if (wrong?.key) noteWrong(wrong.key, wrong.question, [].concat(wrong.answer).join('; '), wrong.now);
  return { saved, ...(saved ? {} : { message: 'That answer has changed or was already checked.' }) };
}
