// The commands an AI uses to find jobs and work through them. server.js adds these to the ten that fill in a form.
import { z } from 'zod';
import { loadSearch, saveSearch, SEARCH_EXAMPLE } from './search.js';
import { addFromFile, addFromText, coverage, isSearching, ranked, startSearch } from './find.js';
import { linkedinAlerts } from './alerts.js';
import { batchReport, finishJob, inBatch, nextJob, putAside } from './batch.js';
import { askLater, facts, openQuestions, saveAnswers } from '../facts.js';

const short = (c) => ({ boards: c.boards, checked: c.checked, left: c.left, failed: c.failed, closed_boards: c.closed_boards,
  sources: c.sources.filter((s) => s.checked || s.failed || s.stopped).map((s) => ({ source: s.source, checked: s.checked, of: s.boards, ...(s.failed ? { failed: s.failed, why: s.why } : {}), ...(s.partly_read ? { partly_read: s.partly_read } : {}), ...(s.stopped ? { stopped: s.stopped } : {}) })),
  not_covered: c.not_covered });

export function listJobs({ limit = 25, min_score = 0, id } = {}) {
  const all = ranked();
  if (id) { const j = all.find((x) => x.id === id); return j ? { ...j, posted: j.posted && new Date(j.posted).toISOString().slice(0, 10) } : { message: 'No job with this id on the list.' }; }
  const show = all.filter((j) => j.score >= min_score);
  return { total: all.length, shown: Math.min(limit, show.length), match_threshold: loadSearch().match_threshold, searching_now: isSearching(),
    jobs: show.slice(0, limit).map((j) => ({ id: j.id, score: j.score, title: j.title, company: j.company, place: j.location || 'not stated', url: j.url, why: j.why, found_on: j.sources, ...(j.direct ? {} : { open_yourself: true }) })) };
}
export async function find({ wait_seconds = 45 } = {}) {
  const run = startSearch();
  run.done.catch(() => {}); // the search goes on after this answer, so a late failure must not stop the server
  const done = await Promise.race([run.done.then(() => true), new Promise((r) => { const t = setTimeout(() => r(false), wait_seconds * 1000); t.unref?.(); })]);
  const c = coverage();
  return { state: done ? 'finished' : 'still_searching', checked_now: run.checked, new_jobs: run.found, message: done ? 'Every board that was due has been tried. Tell the user what failed and what is not covered.' : `Still going: ${c.left} boards left. It carries on while this is open, and picks up where it stopped next time. Call get_jobs for the list so far.`, coverage: short(c) };
}

export function addJobTools(tool, h) {
  const list = z.array(z.string()).optional();
  tool('save_search', 'Save what jobs the user wants. Call it with nothing to see the saved search. Take skills from their resume, and ask the user for the rest: never guess places, pay or level. Raise daily_cap or lower match_threshold only when the user says so.',
    { titles: list, not_titles: list, levels: z.array(z.enum(['intern', 'entry', 'senior', 'lead', 'executive'])).optional(), places: list, remote: z.enum(['yes', 'no', 'only']).optional(), countries: list, skills: list, years: z.number().nullable().optional(), min_salary: z.number().nullable().optional(), currency: z.string().optional(), skip_if_says: list.describe('leave out jobs whose description has any of these words'), not_companies: list, first_companies: list, posted_within_days: z.number().nullable().optional(), match_threshold: z.number().optional(), daily_cap: z.number().optional(), company_cap: z.number().optional() },
    (a) => (Object.keys(a).length ? saveSearch(a) : loadSearch() || { empty: true, example: SEARCH_EXAMPLE }));
  tool('find_jobs', 'Look through employers\' job boards and open job feeds for jobs that fit the saved search. A first full pass takes hours, so it answers early and carries on. Always tell the user which sources failed or are not covered.', { wait_seconds: z.number().max(240).optional() }, find);
  tool('get_jobs', 'The jobs found so far, best match first. Pass an id for the whole description. Jobs marked open_yourself can only be opened by the user.', { limit: z.number().max(100).optional(), min_score: z.number().optional(), id: z.string().optional() }, listJobs);
  tool('linkedin_alerts', 'The LinkedIn job alerts the user should turn on for their saved search. Give them the links one at a time to open in their own browser, never open them yourself, and pass turned_on once they say an alert is on. For other job titles, ask the user and add them with save_search first.',
    { turned_on: z.array(z.number().int()).optional().describe('alert numbers'), turned_off: z.array(z.number().int()).optional(), most: z.number().int().min(1).max(20).optional() }, linkedinAlerts);
  tool('add_jobs', 'Add jobs from text: links the user pastes, or a LinkedIn job alert email they paste or save as a file. LinkedIn itself is never opened.', { text: z.string().optional(), file: z.string().optional().describe('full path to a saved .eml or .txt') }, ({ text, file }) => (file ? addFromFile(file) : addFromText(text || '')));
  tool('next_job', 'The next job to apply to: the best one at or above the match threshold, if the daily cap allows. Apply to it, then call finish_job.', {}, () => nextJob());
  tool('ask_later', 'The open job needs facts that only the user has, such as "Do you have an active RN license?", and they are not here to ask. Saves the questions, lets this job wait, and you carry on with next_job. If the user is here, just ask them. Write each question so it makes sense on its own, and so the answer can be used for other jobs too.',
    { questions: z.array(z.string()).min(1).max(20) }, ({ questions }) => {
      if (!h?.url || !h.log) return { message: 'No job is open. Call open_job first.' };
      const j = inBatch(h.url) || {};
      const r = askLater({ url: h.url, title: j.title || h.job, company: j.company, questions });
      if (!r.waiting.length) return { ...r, message: r.already_known ? 'Nothing to wait for. Use the answers in already_known.' : 'Nothing was saved.' };
      return { ...r, in_batch: Boolean(putAside(h.url)), message: 'Saved. Go on with the next job. Ask the user everything in one message at the end, then call save_answers.' };
    });
  tool('save_answers', 'Save what the user answered to the questions from ask_later, by id. Facts about them are kept and never asked again. Only send what the user said in their own words. Returns the jobs that can go on. Leave answers out to see the open questions.',
    { answers: z.record(z.string(), z.string()).optional() }, ({ answers }) => (answers ? { ...saveAnswers(answers), next: 'Go on with these: call next_job for jobs from a batch, or open_job with the url for others. Visa and pay answers given here count for that one job. To use one for later jobs, the user can type it on the tracker page and tick the box, or run "opensubmit answers".' } : { questions_waiting: openQuestions(), known: facts() }));
  tool('finish_job', 'Say how a job from next_job ended. "submitted" only counts if the application log agrees. "again" puts it back on the list. Leave out the id to see today\'s batch.',
    { id: z.string().optional(), result: z.enum(['submitted', 'ready', 'skipped', 'closed', 'needs_user', 'again']).optional(), note: z.string().optional().describe('why it was skipped, or what the user must answer') },
    ({ id, result, note }) => (id && result ? finishJob({ id, result, note }) : batchReport()));
}
