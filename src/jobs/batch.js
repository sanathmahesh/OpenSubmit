// Works through the best jobs one at a time. This only hands out jobs and keeps count:
// filling and Submit stay in the harness, with all of its checks and the person's auto-submit switch.
import { jobKey, loadConfig } from '../store.js';
import { everyApplication } from '../tracker/data.js';
import { change, read } from './files.js';
import { company, sameTitle } from './match.js';
import { asked, fillIn, placesMeet, ranked } from './find.js';
import { cutoff } from './search.js';
import { noteEnd } from '../results.js';
import { doneWaiting, jobAnswers, openQuestions } from '../facts.js';
import { neverOpen } from './sources.js';

const DAY = 864e5;
const day = (t) => new Date(t).toLocaleDateString('en-CA'); // the person's own day, not UTC
const COUNTS = new Set(['taken', 'submitted', 'unclear', 'refused', 'ready', 'needs_user']); // skipped and closed jobs don't use up the cap
// A job waiting for an answer costs no slot today, but its twin at the same company still must not go out.
const HELD = new Set([...COUNTS, 'waiting']);
const key = (u) => { try { return jobKey(u); } catch { return u; } };

// What the application log or the person says wins over what the AI says.
const applications = () => new Map(everyApplication().map((r) => [r.key, r]).reverse());
const truth = (entry, apps) => { const a = apps.get(entry.key); return a && ['submitted', 'unclear', 'refused'].includes(a.status) ? a.status : entry.state; };

export function batchStatus({ now = Date.now(), search = asked() } = {}) {
  const apps = applications(); const queue = Object.entries(read('queue.json', {})).map(([id, q]) => ({ id, ...q, state: truth(q, apps) }));
  const today = queue.filter((q) => COUNTS.has(q.state) && day(q.at) === day(now));
  return { queue, apps, used: today.length, left: search.daily_cap ? Math.max(0, search.daily_cap - today.length) : null }; // null is no limit
}

function picks(search, { queue, apps }, now) {
  const done = new Set(queue.map((q) => q.id));
  const sent = [...queue.filter((q) => HELD.has(q.state)), ...[...apps.values()].filter((a) => !queue.some((q) => q.key === a.key)).map((a) => ({ title: a.job, company: a.company || '', place: '', at: Date.parse(a.started) }))];
  const open = ranked({ search, now }).filter((j) => (j.asked || j.score >= cutoff(search)) && j.direct && !neverOpen(j.url) && !done.has(j.id) && !(j.urls || [j.url]).some((u) => apps.has(key(u))));
  // Links the person pasted go first, in their order. They picked those openings themselves, so only the same link counts as a repeat.
  return [...open.filter((j) => j.asked).sort((a, b) => a.asked - b.asked), ...open.filter((j) => !j.asked)
    // One job goes out once. The same title in another city is another job; with no city to tell them apart, it counts as the same.
    .filter((j) => !sent.some((q) => q.company && company(q.company) === company(j.company) && sameTitle(q.title, j.title) && placesMeet(q.place, j.location)))
    .filter((j) => !search.company_cap || sent.filter((q) => q.company && company(q.company) === company(j.company) && now - q.at < 30 * DAY).length < search.company_cap)];
}

// Every answer also says what is still waiting for the person, so all of it can be asked in one message.
export async function nextJob(o) {
  const r = await pickNext(o); const open = openQuestions();
  return open.length ? { ...r, questions_waiting: open, ...(r.state === 'apply' ? {} : { ask_now: 'Ask the user all of questions_waiting in one message, then call save_answers. The jobs that were waiting come back from next_job.' }) } : r;
}
async function pickNext({ now = Date.now(), opener } = {}) {
  const search = asked(); const st = batchStatus({ now, search });
  const open = st.queue.find((q) => q.state === 'taken');
  if (open) return { state: 'unfinished', job: { id: open.id, title: open.title, company: open.company, url: open.url }, message: 'This one was started and never finished. Open it with open_job, or close it with finish_job.' };
  if (st.left === 0) return { state: 'done_for_today', used: st.used, message: `The daily cap of ${search.daily_cap} is reached. Stop here. Change it only if the user asks.` };
  // Jobs the person has answered for go first.
  for (const w of st.queue.filter((q) => q.state === 'waiting')) {
    const a = jobAnswers(w.url);
    if (a.open) continue;
    const took = change('queue.json', {}, (q) => { if (q[w.id]?.state !== 'waiting') return false; Object.assign(q[w.id], { state: 'taken', at: now }); return true; });
    if (!took) continue;
    return { state: 'apply', resumed: true, ...(st.left === null ? {} : { left_today: st.left - 1 }), auto_submit: loadConfig().auto_submit, job: { id: w.id, title: w.title, company: w.company, url: w.url, score: w.score }, answers: a.answers,
      message: 'The user has answered what this job was waiting for. If an answer rules the job out, call finish_job with "skipped". Otherwise open it with open_job, fill it in again, and use their answers, with those ids in user_said.' };
  }
  // Read the page before spending a slot on it: many lists leave the description out, and it can change the score.
  for (let tries = 0; tries < 25; tries++) {
    const job = picks(search, st, now)[0];
    if (!job) break;
    if (!job.description && !job.read_at) { await fillIn(job.id, opener); continue; }
    const took = change('queue.json', {}, (q) => {
      if (q[job.id] || Object.values(q).some((x) => x.state === 'taken' && truth(x, st.apps) === 'taken')) return false;
      q[job.id] = { state: 'taken', at: now, key: key(job.url), url: job.url, title: job.title, company: job.company, place: job.location || '', score: job.score }; return true;
    });
    if (!took) return { state: 'busy', message: 'Another batch just took a job. Try again when it is finished.' };
    const auto = loadConfig().auto_submit;
    return {
      state: 'apply', ...(st.left === null ? {} : { left_today: st.left - 1 }), auto_submit: auto,
      job: { id: job.id, title: job.title, company: job.company, place: job.location, url: job.url, ...(job.asked ? { user_picked_it: true } : { score: job.score, why: job.why }), found_on: job.sources, description: job.description || 'Not available. Read the job page before you apply.' },
      message: `${job.description ? 'Read the description first. ' : ''}${job.asked ? 'The user pasted this link, so apply even if the match is poor. Call finish_job with "skipped" only if it needs a license, degree or clearance they do not have, or is not a job. Otherwise' : 'If it does not suit the user, call finish_job with "skipped". Otherwise'} call open_job with the url and fill it in. ${auto ? 'At the review page call submit.' : 'Auto-submit is off, so stop at the review page and let the user press Submit.'} If it needs something only the user knows, such as a license, call ask_later with the questions, and carry on with the next job. For anything else that needs them, call finish_job with "needs_user". Then call next_job.`,
    };
  }
  const waiting = ranked({ search, now }).filter((j) => j.score >= cutoff(search) && !j.direct).length;
  return { state: 'no_more_jobs', message: `Nothing left at ${cutoff(search)} or above. Run find_jobs, or ask the user if they want to stretch further.${search.stretch === 'far' ? '' : ' save_search has stretch for that.'}`, ...(waiting ? { open_yourself: `${waiting} more fit but are only on sites OpenSubmit does not apply through. get_jobs lists them.` } : {}) };
}

export function finishJob({ id, result, note = '' }) {
  const apps = applications();
  return change('queue.json', {}, (q) => {
    const j = q[id]; if (!j) return { saved: false, message: 'No job with this id was handed out.' };
    const real = truth(j, apps);
    if (['submitted', 'unclear', 'refused'].includes(real)) j.state = real;
    else if (result === 'submitted') return { saved: false, message: 'The application log does not show it as submitted, so it is not recorded as submitted. Call submit, or confirm_submitted after the user presses Submit.' };
    else if (result === 'again') { doneWaiting(j.url); delete q[id]; return { saved: true, state: 'back on the list' }; } else j.state = result;
    if (j.state !== 'waiting') doneWaiting(j.url);
    noteEnd(j.key, { result: j.state, ...(note && note !== j.note ? { note: String(note).slice(0, 500) } : {}) });
    if (note) j.note = String(note).slice(0, 500);
    return { saved: true, state: j.state };
  });
}

// One line per job for the person: what went out, what is waiting for them, and why the rest was passed over.
export function batchReport(o = {}) {
  const open = openQuestions();
  const { queue, used, left } = batchStatus(o);
  return { used_today: used, ...(left === null ? {} : { left_today: left }), ...(open.length ? { questions_waiting: open } : {}), jobs: queue.sort((a, b) => b.at - a.at).slice(0, 50).map(({ id, state, title, company: c, url, score, note, at }) => ({ id, state, title, company: c, url, score, ...(note ? { note } : {}), on: day(at) })) };
}

// The job from the batch that is open now, if it is one. It can wait for an answer, and then the next one can start.
const taken = (q, url) => Object.values(q).find((x) => x.state === 'taken' && (x.key === key(url) || x.url === url));
export const inBatch = (url) => taken(read('queue.json', {}), url);
export const nameJob = (url, title) => change('queue.json', {}, (q) => { const hit = taken(q, url); if (hit && !hit.title) hit.title = title; });
export const putAside = (url) => change('queue.json', {}, (q) => { const hit = taken(q, url); if (hit) hit.state = 'waiting'; return Boolean(hit); });
