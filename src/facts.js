// Facts the profile doesn't have, such as a license. The person is asked once, the answer is kept, and the job waits without holding up others.
import crypto from 'node:crypto';
import { jobKey, loadProfile } from './store.js';
import { change, read } from './jobs/files.js';
import { CONSENT, isPersonal, needsPerson, norm } from './rules.js';
import { SECRET } from './signin.js';
import { loadStanding, saveStanding, standingAnswer } from './standing.js';

const FACTS = 'facts.json'; // { question: { question, answer, at } }
const ASKS = 'questions.json'; // { id: { question, jobs: [{ key, title, company, url }], asked_at, answered_at?, answer?, once } }. The tracker page reads this too.
const flat = (s, max = 300) => String(s ?? '').replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const idOf = (s) => crypto.createHash('sha1').update(s).digest('hex').slice(0, 8);
const keyOf = (url) => { try { return jobKey(url); } catch { return url; } };

// Only true for one job or company, so never kept as a fact about the person.
export const ONE_COMPANY = /\b(this|your|our) (job|role|position|company|team|hospital|store|school|firm|organi[sz]ation)\b|\b(worked|employed|interviewed|applied)\b.*\b(at|by|for|with|before|here)\b|\bwhy\b/i;

export const facts = () => Object.values(read(FACTS, {})).map(({ question, answer }) => ({ question, answer }));
export const factFor = (label) => read(FACTS, {})[norm(label)]?.answer;
export function forgetFact(question) {
  return change(FACTS, {}, (f) => { const k = norm(question); const had = k in f; delete f[k]; return had; });
}

// Puts questions aside for later. A job can wait on several, and one question can hold several jobs.
export function askLater({ url, title = '', company = '', questions }) {
  const key = keyOf(url); const kept = []; const refused = []; const known = [];
  change(ASKS, {}, (w) => {
    for (const raw of questions) {
      const question = flat(raw);
      if (!question) continue;
      if (SECRET.test(question) && question.length < 80) { refused.push({ question, why: 'passwords and codes are never asked for here' }); continue; }
      if (isPersonal(question)) { refused.push({ question, why: 'answers to personal questions are only kept if the user types them: ask them to run "opensubmit answers", or to answer while the job is open' }); continue; }
      const have = factFor(question);
      if (have !== undefined) { known.push({ question, answer: have }); continue; }
      // A question about a visa, pay or terms is answered for one job at a time.
      const once = needsPerson(question) || ONE_COMPANY.test(question);
      const id = idOf(norm(question) + (once ? key : ''));
      const at = w[id] ||= { question, jobs: [], once, asked_at: Date.now() };
      delete at.answer; delete at.answered_at;
      if (!at.jobs.some((j) => j.key === key)) at.jobs.push({ key, title: flat(title, 120), company: flat(company, 120), url });
      kept.push({ id, question });
    }
  });
  return { waiting: kept, ...(known.length ? { already_known: known } : {}), ...(refused.length ? { not_saved: refused } : {}) };
}

export const openQuestions = () => Object.entries(read(ASKS, {})).filter(([, q]) => !q.answered_at)
  .map(([id, q]) => ({ id, question: q.question, for: q.jobs.map((j) => j.title || j.url) }));
const about = (q, key) => q.jobs.some((j) => j.key === key);
// What one job is waiting for, and what was answered for it.
export function jobAnswers(url) {
  const key = keyOf(url); const mine = Object.values(read(ASKS, {})).filter((q) => about(q, key));
  return { asked: mine.length, open: mine.filter((q) => !q.answered_at).length, answers: Object.fromEntries(mine.filter((q) => q.answered_at).map((q) => [q.question, q.answer])) };
}
// With nobody there, code decides what the person said: only the exact question they were asked, with the exact answer they gave.
// Never for terms or signatures: "I agree" says nothing about what they would be agreeing to.
export function saidBefore(url, given) {
  const was = new Map(Object.entries(jobAnswers(url).answers).map(([q, a]) => [norm(q), norm(a)]));
  return Object.keys(given).filter((id) => !CONSENT.test(id) && [id, id.split(' / ').at(-1)].some((x) => was.has(norm(x)) && was.get(norm(x)) === norm([].concat(given[id]).join(', '))));
}
export function doneWaiting(url) {
  const key = keyOf(url);
  if (!Object.values(read(ASKS, {})).some((q) => about(q, key))) return;
  change(ASKS, {}, (w) => { for (const [id, q] of Object.entries(w)) { q.jobs = q.jobs.filter((j) => j.key !== key); if (!q.jobs.length) delete w[id]; } });
}

// The person's replies. Only questions that were put aside can be answered, so a web page can't slip in a fact of its own.
export function saveAnswers(given) {
  const saved = []; const unknown = []; const jobs = new Map();
  change(ASKS, {}, (w) => {
    for (const [id, raw] of Object.entries(given)) {
      const q = Object.hasOwn(w, id) ? w[id] : null; const answer = flat(raw, 2000);
      if (!q || !answer) { unknown.push(id); continue; }
      q.answer = answer; q.answered_at = Date.now(); saved.push(id);
      if (!q.once) change(FACTS, {}, (f) => { f[norm(q.question)] = { question: q.question, answer, at: new Date().toISOString() }; });
      for (const j of q.jobs) jobs.set(j.key, j);
    }
  });
  const ready = [...jobs.values()].filter((j) => !jobAnswers(j.url).open);
  return { saved: saved.length, ...(unknown.length ? { no_such_question: unknown } : {}), ready: ready.map((j) => ({ url: j.url, title: j.title, answers: jobAnswers(j.url).answers })) };
}

// Visa, pay and similar questions that a setup answer could cover from now on. The wording has to pass the same exact match as on a form.
const KEEP = { work_authorization: ['Yes', 'No'], sponsorship: ['Yes', 'No'], relocation: ['Yes', 'No'], background_check: ['Yes', 'No'], salary: ['1'] };
export function keepable(question, saved = loadStanding()) {
  if (!saved.country || ONE_COMPANY.test(question)) return null;
  const covers = (key) => KEEP[key].every((v) => standingAnswer({ label: question, type: 'text' }, { country: saved.country, [key]: v }) === v);
  const key = Object.keys(KEEP).find(covers);
  // "No, I don't need a visa today" says nothing about later, and the setup answer covers both.
  if (!key || (key === 'sponsorship' && !/\bfuture\b/i.test(question))) return null;
  return { key, country: saved.country };
}
// For the tracker page only, where the person types the answer. "keep" also saves it with the setup answers.
// The AI has no way to do that: a wrong answer, or one a job page planted, would be repeated on every later job.
export function answerQuestion(id, value, { keep = false } = {}) {
  const all = read(ASKS, {}); const q = Object.hasOwn(all, id) ? all[id] : null;
  if (!keep || !q?.once) return saveAnswers({ [id]: value });
  const can = keepable(q.question);
  if (!can) return { saved: 0, message: 'This answer can only be used for this job. Untick the box and save it again.' };
  let answer = flat(value, 2000);
  if (KEEP[can.key].length > 1) {
    answer = { yes: 'Yes', no: 'No' }[answer.toLowerCase()];
    if (!answer) return { saved: 0, message: 'To use this for later jobs, answer just Yes or No.' };
  }
  if (!answer) return { saved: 0, message: 'Type an answer first.' };
  saveStanding({ ...loadStanding(), [can.key]: answer });
  // Other waiting jobs that ask the same thing are answered too.
  const same = Object.entries(all).filter(([, x]) => !x.answered_at && x.once && keepable(x.question)?.key === can.key).map(([k]) => k);
  return { ...saveAnswers(Object.fromEntries([id, ...same].map((k) => [k, answer]))), kept: true };
}

// Licenses and certificates are the easiest thing for an AI to make up, and the worst. The profile, the resume or the person has to mention it.
const CREDENTIAL = /\b(licen[sc]e[sd]?|licensure|certifi(ed|cate|cates|cation|cations)|credential(s|ed)?|board.certified|registered nurse|accredit(ed|ation)|cdl|cpr|bls|acls|notary)\b/i;
const COMMON = new Set('a an the do does did you your have has had hold holding are is be been currently current active valid any which what when where who if so and or of in for to with by on at from please list provide enter select state states number yes no license licensed licence licenses licenses certification certifications certified certificate certificates credential credentials professional required relevant must date expiration expiry obtain within able it this that role job position'.split(' '));
const telling = (s) => norm(s).split(' ').map((x) => x.replace(/[.%#$]+$/, '')).filter((x) => x.length > 1 && !COMMON.has(x));
export function needsProof(label, answer) {
  if (!CREDENTIAL.test(label) || /^(no|none|n\/a|not applicable)\b/i.test(flat(answer))) return false;
  const asked = telling(label);
  const known = new Set(telling(JSON.stringify([loadProfile() || {}, facts()])));
  // "Do you have any licenses?" names none, so then the answer has to be something known.
  const words = asked.length ? asked : telling(Array.isArray(answer) ? answer.join(' ') : answer);
  return !words.length || !words.some((x) => known.has(x));
}
