// The commands an AI uses to find jobs and work through them. server.js adds these to the ten that fill in a form.
import { z } from 'zod';
import { cutoff, loadSearch, saveSearch, SEARCH_EXAMPLE } from './search.js';
import { TITLES } from './task.js';
import { addEmployers } from './employers.js';
import { addLinks, addPasted, addPastedFile } from './links.js';
import { addFound, addFromText, asked, coverage, judgeJobs, isSearching, ranked, startSearch } from './find.js';
import { linkedinAlerts } from './alerts.js';
import { batchReport, finishJob, inBatch, nextJob, putAside } from './batch.js';
import { read } from './files.js';
import { askLater, facts, jobAnswers, openQuestions, saveAnswers } from '../facts.js';

const short = (c) => ({ boards: c.boards, checked: c.checked, left: c.left, failed: c.failed, closed_boards: c.closed_boards,
  sources: c.sources.filter((s) => s.checked || s.failed || s.stopped).map((s) => ({ source: s.source, checked: s.checked, of: s.boards, ...(s.failed ? { failed: s.failed, why: s.why } : {}), ...(s.partly_read ? { partly_read: s.partly_read } : {}), ...(s.stopped ? { stopped: s.stopped } : {}) })),
  not_covered: c.not_covered });

// The part of a description that says what the job is and asks for, not the opening lines about the company.
export function gist(text = '', most = 1200) {
  if (text.length <= most) return text;
  const at = text.search(/(^|\n)[^\n]{0,40}\b(requirements?|qualifications?|responsibilit|what you.{0,12}(do|need|bring)|you (will|have)|duties|must have|about the (role|job)|position summary|job summary|the role)\b/i);
  const from = at > 0 ? Math.min(at, text.length - most) : 0;
  return `${from ? '... ' : ''}${text.slice(from, from + most).trim()} ...`;
}
export function listJobs({ limit, min_score = 0, id, to_judge } = {}) {
  const all = ranked(); limit ??= to_judge ? 10 : 25;
  if (to_judge) {
    const s = asked(); const left = all.filter((j) => !j.judged);
    return { they_want: s.wish || s.titles.join(', '), ...(s.skills.length ? { skills: s.skills } : {}), ...(s.years != null ? { years: s.years } : {}), not_judged_yet: left.length,
      jobs: left.slice(0, Math.min(limit, 25)).map((j) => ({ id: j.id, title: j.title, company: j.company, place: j.location || 'not stated', ...(j.salary ? { pay: j.salary } : {}), says: gist(j.description || j.snippet) || `No description. ${j.direct ? `Read ${j.url}` : 'Judge by the title'}` })) };
  }
  if (id) { const j = all.find((x) => x.id === id); return j ? { ...j, posted: j.posted && new Date(j.posted).toISOString().slice(0, 10) } : { message: 'No job with this id on the list.' }; }
  const show = all.filter((j) => j.score >= min_score);
  return { total: all.length, shown: Math.min(limit, show.length), applies_from: cutoff(asked()), searching_now: isSearching(),
    jobs: show.slice(0, limit).map((j) => ({ id: j.id, score: j.score, title: j.title, company: j.company, place: j.location || 'not stated', url: j.url, why: j.why, ...(j.judged ? {} : { not_judged: true }), found_on: j.sources, ...(j.direct ? {} : { open_yourself: true }) })) };
}
export async function find({ wait_seconds = 45 } = {}) {
  const joined = isSearching(); const run = startSearch();
  run.done.catch(() => {}); // the search goes on after this answer, so a late failure must not stop the server
  // The call that starts a search answers as soon as there is something good to show. A later one waits its full time.
  const done = await Promise.race([run.done.then(() => true), ...(joined ? [] : [run.first.then(() => false)]), new Promise((r) => { const t = setTimeout(() => r(false), wait_seconds * 1000); t.unref?.(); })]);
  const c = coverage(); const best = listJobs({ limit: 10, min_score: cutoff(asked()) });
  return { state: done ? 'finished' : 'still_searching', checked_now: run.checked, new_jobs: run.found, good_so_far: best.jobs.length ? best.jobs : 'none yet', message: done ? 'Every board that was due has been tried. Tell the user what failed and what is not covered.' : `${best.jobs.length ? 'Show the user good_so_far now, and start judging or applying. Do not wait for the rest.' : 'Nothing good yet, so look for employers on the web meanwhile.'} The search goes on by itself for as long as this chat is open (${c.left} boards left, hours in all) and picks up there next time. get_jobs has the newest list.`,
    ...(done ? { coverage: short(c) } : { checked: c.checked, left: c.left, failed: c.failed }) };
}

export function addJobTools(tool, h, { alone = false } = {}) {
  const list = z.array(z.string()).optional();
  tool('save_search', 'Save what jobs the user wants, in any kind of work. Call it with nothing first: it returns the saved search and how to pick titles. The user says it in plain words; you turn that into settings and show them. Take skills from their resume. Never guess pay, level or where they want to work: ask. Change stretch, match_threshold or a cap only when the user says so.',
    { wish: z.string().optional().describe('what the user wants and does not want, in their own words'), titles: list, not_titles: list, levels: z.array(z.enum(['intern', 'entry', 'senior', 'lead', 'executive'])).optional(), places: list.describe('with the towns around them that the user could get to'), remote: z.enum(['yes', 'no', 'only']).optional(), countries: list, skills: list, years: z.number().nullable().optional(), min_salary: z.number().nullable().optional(), currency: z.string().optional(), skip_if_says: list.describe('leave out jobs whose description has any of these words'), not_companies: list, first_companies: list, posted_within_days: z.number().nullable().optional(), match_threshold: z.number().optional(), stretch: z.enum(['none', 'some', 'far']).optional().describe('how far below a good match to apply'), daily_cap: z.number().nullable().optional().describe('null is no limit'), company_cap: z.number().nullable().optional() },
    (a) => (Object.keys(a).length ? saveSearch(a) : ({ ...(loadSearch() || { empty: true, example: SEARCH_EXAMPLE }), how_to_pick_titles: TITLES })));
  tool('find_jobs', 'Look through employers\' job boards and open job feeds for jobs that fit the saved search. Answers within a minute with the first good ones, then carries on by itself. When it has finished, tell the user which sources failed or are not covered.', { wait_seconds: z.number().max(240).optional() }, find);
  tool('get_jobs', 'The jobs found so far, best match first. Pass an id for the whole description, or to_judge for the next ones to judge. Jobs marked open_yourself can only be opened by the user.', { limit: z.number().max(100).optional(), min_score: z.number().optional(), id: z.string().optional(), to_judge: z.boolean().optional() }, listJobs);
  tool('linkedin_alerts', 'The LinkedIn job alerts the user should turn on for their saved search. Give them the links one at a time to open in their own browser, never open them yourself, and pass turned_on once they say an alert is on. For other job titles, ask the user and add them with save_search first.',
    { turned_on: z.array(z.number().int()).optional().describe('alert numbers'), turned_off: z.array(z.number().int()).optional(), most: z.number().int().min(1).max(20).optional() }, linkedinAlerts);
  tool('add_employers', 'Give employers you found on the web. OpenSubmit finds the job board behind each careers page, reads all of it, and keeps it for later searches.',
    { employers: z.array(z.object({ name: z.string(), url: z.string().optional().describe('its careers page') })).min(1).max(15) }, (a) => addEmployers(a));
  tool('judge_jobs', 'Save how well jobs fit the user, after reading them with get_jobs and to_judge. Your score replaces the rough one. Jobs that fall short of what the user set are never applied to.',
    { jobs: z.array(z.object({ id: z.string(), fit: z.number().describe('0 to 100'), why: z.string().describe('one short sentence, with anything missing') })).min(1) }, judgeJobs);
  tool('add_jobs', 'Queue links the user pastes, up to 500 at once (text, copied as they are), add openings you found on the web (jobs), or read a LinkedIn job alert email they paste or save as a file. LinkedIn is never opened: its jobs are looked up on the employer\'s own board.',
    { jobs: z.array(z.object({ title: z.string(), company: z.string(), place: z.string().optional(), url: z.string().describe('the opening on the employer\'s own site'), description: z.string().optional() })).max(30).optional(), text: z.string().optional(), file: z.string().optional().describe('full path to a saved .eml or .txt'), from_user: z.boolean().optional().describe('true only if these jobs are the user\'s own links') },
    // With nobody there, no link can be the person's own pick.
    ({ jobs, text, file, from_user }) => (jobs?.length ? (from_user && !alone ? addLinks(jobs) : addFound(jobs)) : alone ? addFromText(text || '') : file ? addPastedFile(file) : addPasted(text || '')));
  tool('next_job', 'The next job to apply to: the best one that fits well enough. Apply to it, then call finish_job.', {}, () => nextJob());
  tool('ask_later', alone ? 'The open job needs facts that only the person has, such as "Do you have an active RN license?". Saves the questions for them and lets this job wait for a later run. Call it once with all of them. Copy each question word for word from the form.' : 'The open job needs facts that only the user has, such as "Do you have an active RN license?", and they are not here to ask. Saves the questions, lets this job wait, and you carry on with next_job. If the user is here, just ask them. Write each question so it makes sense on its own, and so the answer can be used for other jobs too.',
    { questions: z.array(z.string()).min(1).max(20) }, ({ questions }) => {
      if (!h?.url || !h.log) return { message: 'No job is open. Call open_job first.' };
      const j = inBatch(h.url) || {};
      // Asked and answered once already. Asking again in other words could go on every day.
      if (alone && j.state && jobAnswers(h.url).asked) return { message: 'The person already answered questions for this job once. Use those answers. If more is needed, call finish_job with "needs_user" and say what in the note.' };
      const r = askLater({ url: h.url, title: j.title || h.job, company: j.company, questions });
      if (r.waiting.length) h.result?.stopped('waiting for your answer', questions.join('; '));
      if (!r.waiting.length) return { ...r, message: r.already_known ? 'Nothing to wait for. Use the answers in already_known.' : 'Nothing was saved.' };
      return { ...r, in_batch: Boolean(putAside(h.url)), message: alone ? 'Saved. This job waits for the answers. Stop here.' : 'Saved. Go on with the next job. Ask the user everything in one message at the end, then call save_answers.' };
    });
  tool('save_answers', 'Save what the user answered to the questions from ask_later, by id. Facts about them are kept and never asked again. Only send what the user said in their own words. Returns the jobs that can go on. Leave answers out to see the open questions.',
    { answers: z.record(z.string(), z.string()).optional() }, ({ answers }) => (answers ? { ...saveAnswers(answers), next: 'Go on with these: call next_job for jobs from a batch, or open_job with the url for others. Visa and pay answers given here count for that one job. To use one for later jobs, the user can type it on the tracker page and tick the box, or run "opensubmit answers".' } : { questions_waiting: openQuestions(), known: facts() }));
  tool('finish_job', 'Say how a job from next_job ended. "submitted" only counts if the application log agrees. "again" puts it back on the list. Leave out the id to see today\'s batch.',
    { id: z.string().optional(), result: z.enum(['submitted', 'ready', 'skipped', 'closed', 'needs_user', 'again']).optional(), note: z.string().optional().describe('why it was skipped, or what the user must answer') },
    ({ id, result, note }) => {
      if (!id || !result) return batchReport();
      const key = read('queue.json', {})[id]?.key; const r = finishJob({ id, result, note });
      if (r.saved && ['skipped', 'closed', 'again'].includes(result)) h?.letGo?.(key);
      return r;
    });
}
