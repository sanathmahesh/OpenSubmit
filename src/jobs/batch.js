// Works through the best jobs one at a time. This only hands out jobs and keeps count:
// filling and Submit stay in the harness, with all of its checks and the person's auto-submit switch.
import { jobKey, loadConfig } from '../store.js';
import { everyApplication } from '../tracker/data.js';
import { change, read } from './files.js';
import { company, sameTitle } from './match.js';
import { fillIn, ranked } from './find.js';
import { need } from './search.js';
import { neverOpen } from './sources.js';

const DAY = 864e5;
const day = (t) => new Date(t).toLocaleDateString('en-CA'); // the person's own day, not UTC
const COUNTS = new Set(['taken', 'submitted', 'unclear', 'refused', 'ready', 'needs_user']); // skipped and closed jobs don't use up the cap
const key = (u) => { try { return jobKey(u); } catch { return u; } };

// What the application log or the person says wins over what the AI says.
const applications = () => new Map(everyApplication().map((r) => [r.key, r]).reverse());
const truth = (entry, apps) => { const a = apps.get(entry.key); return a && ['submitted', 'unclear', 'refused'].includes(a.status) ? a.status : entry.state; };

export function batchStatus({ now = Date.now(), search = need() } = {}) {
  const apps = applications(); const queue = Object.entries(read('queue.json', {})).map(([id, q]) => ({ id, ...q, state: truth(q, apps) }));
  const today = queue.filter((q) => COUNTS.has(q.state) && day(q.at) === day(now));
  return { queue, apps, used: today.length, left: Math.max(0, search.daily_cap - today.length) };
}

function picks(search, { queue, apps }, now) {
  const done = new Set(queue.map((q) => q.id));
  const sent = [...queue.filter((q) => COUNTS.has(q.state)), ...[...apps.values()].filter((a) => !queue.some((q) => q.key === a.key)).map((a) => ({ title: a.job, company: a.company || '', at: Date.parse(a.started) }))];
  return ranked({ search, now }).filter((j) => j.score >= search.match_threshold && j.direct && !neverOpen(j.url) && !done.has(j.id) && !(j.urls || [j.url]).some((u) => apps.has(key(u))))
    // The same job title at one company goes out once, even if it is listed in five cities.
    .filter((j) => !sent.some((q) => q.company && company(q.company) === company(j.company) && sameTitle(q.title, j.title)))
    .filter((j) => sent.filter((q) => q.company && company(q.company) === company(j.company) && now - q.at < 30 * DAY).length < search.company_cap);
}

export async function nextJob({ now = Date.now(), opener } = {}) {
  const search = need(); const st = batchStatus({ now, search });
  const open = st.queue.find((q) => q.state === 'taken');
  if (open) return { state: 'unfinished', job: { id: open.id, title: open.title, company: open.company, url: open.url }, message: 'This one was started and never finished. Open it with open_job, or close it with finish_job.' };
  if (!st.left) return { state: 'done_for_today', used: st.used, message: `The daily cap of ${search.daily_cap} is reached. Stop here. Raise it only if the user asks.` };
  // Read the page before spending a slot on it: many lists leave the description out, and it can change the score.
  for (let tries = 0; tries < 25; tries++) {
    const job = picks(search, st, now)[0];
    if (!job) break;
    if (!job.description && !job.read_at) { await fillIn(job.id, opener); continue; }
    const took = change('queue.json', {}, (q) => {
      if (q[job.id] || Object.values(q).some((x) => x.state === 'taken' && truth(x, st.apps) === 'taken')) return false;
      q[job.id] = { state: 'taken', at: now, key: key(job.url), url: job.url, title: job.title, company: job.company, score: job.score }; return true;
    });
    if (!took) return { state: 'busy', message: 'Another batch just took a job. Try again when it is finished.' };
    const auto = loadConfig().auto_submit;
    return {
      state: 'apply', left_today: st.left - 1, auto_submit: auto,
      job: { id: job.id, title: job.title, company: job.company, place: job.location, url: job.url, score: job.score, why: job.why, found_on: job.sources, description: job.description || 'Not available. Read the job page before you apply.' },
      message: `${job.description ? 'Read the description first. ' : ''}If it does not suit the user, call finish_job with "skipped". Otherwise call open_job with the url and fill it in. ${auto ? 'At the review page call submit.' : 'Auto-submit is off, so stop at the review page and let the user press Submit.'} If a question is the user's to answer and they are not here, call finish_job with "needs_user". Then call next_job.`,
    };
  }
  const waiting = ranked({ search, now }).filter((j) => j.score >= search.match_threshold && !j.direct).length;
  return { state: 'no_more_jobs', message: `Nothing left at ${search.match_threshold} or above. Run find_jobs, or ask the user if they want a lower threshold.`, ...(waiting ? { open_yourself: `${waiting} more fit but are only on sites OpenSubmit does not apply through. get_jobs lists them.` } : {}) };
}

export function finishJob({ id, result, note = '' }) {
  const apps = applications();
  return change('queue.json', {}, (q) => {
    const j = q[id]; if (!j) return { saved: false, message: 'No job with this id was handed out.' };
    const real = truth(j, apps);
    if (['submitted', 'unclear', 'refused'].includes(real)) j.state = real;
    else if (result === 'submitted') return { saved: false, message: 'The application log does not show it as submitted, so it is not recorded as submitted. Call submit, or confirm_submitted after the user presses Submit.' };
    else if (result === 'again') { delete q[id]; return { saved: true, state: 'back on the list' }; } else j.state = result;
    if (note) j.note = String(note).slice(0, 500);
    return { saved: true, state: j.state };
  });
}

// One line per job for the person: what went out, what is waiting for them, and why the rest was passed over.
export function batchReport(o = {}) {
  const { queue, used, left } = batchStatus(o);
  return { used_today: used, left_today: left, jobs: queue.sort((a, b) => b.at - a.at).slice(0, 50).map(({ id, state, title, company: c, url, score, note, at }) => ({ id, state, title, company: c, url, score, ...(note ? { note } : {}), on: day(at) })) };
}
