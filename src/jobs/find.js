// Goes through every board and feed, keeps the jobs that fit, and keeps count of what was and was not checked.
// A full pass over the employer list takes hours, so it carries on where it stopped and can run a little at a time.
import crypto from 'node:crypto';
import fs from 'node:fs';
import { cleanPath } from '../resume.js';
import { loadProfile } from '../store.js';
import { change, lock, read, write } from './files.js';
import { company, fold, placeFit, ruleOut, sameTitle, score, titleFit, yearsWorked } from './match.js';
import { checkLink } from '../safety.js';
import { covered } from './extra.js';
import { allBoards, boardsOf, clean, gaps, jobsFromText, jobsWithoutLinks, neverOpen, readBoard, readPosting, urlKey } from './sources.js';
import { cutoff, loadSearch, need } from './search.js';
import { alertsGap } from './alerts.js';

const HOUR = 36e5;
const AGAIN = 20 * HOUR; // a board is read once a day
const SOON = HOUR; // a board that failed gets another try
const DEAD = 14 * 24 * HOUR; // a board that no longer exists is tried again after two weeks
// Boards read at the same time on each job system. Systems that answer from one address get fewer.
const LANES = { adzuna: 1, usajobs: 1, paylocity: 2, join: 2, ashby: 4, lever: 3, smartrecruiters: 4, workable: 2, workday: 4, 'adp-myjobs': 2, 'zoho-recruit': 3 };
const TIMEOUT = 90000;
const GIVE_UP = 8; // refusals or dead connections in a row before a job system is left alone
const waitFor = (r) => (r.why === 'gone' ? DEAD : r.ok ? AGAIN : SOON);

const idOf = (url) => crypto.createHash('sha1').update(urlKey(url)).digest('hex').slice(0, 10);
const sameSearch = (s) => crypto.createHash('sha1').update(JSON.stringify([...s.titles].map((t) => t.toLowerCase()).sort())).digest('hex').slice(0, 12);

const words = (s) => new Set(String(s || '').toLowerCase().split(/[^\p{L}]+/u).filter((x) => x.length > 2 && !['remote', 'usa', 'united', 'states', 'hybrid'].includes(x)));
export const placesMeet = (a, b) => { const x = words(a); const y = words(b); return !x.size || !y.size || [...x].some((w) => y.has(w)); };
// These come from websites and are shown to an AI, so they stay one short line without invisible letters.
const line = (s) => s.replace(/(?!\s)[\p{Cc}\p{Cf}]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 300);
// Adds jobs to the list. The same job seen in two places becomes one entry that names both,
// and the employer's own link wins. Two openings on one employer's board always stay two.
export function mergeJobs(list, found, now = Date.now()) {
  const byKey = new Map(Object.values(list).flatMap((j) => (j.urls || [j.url]).map((u) => [urlKey(u), j])));
  const byName = new Map();
  const nameKey = (j) => company(j.company);
  for (const j of Object.values(list)) if (nameKey(j)) byName.set(nameKey(j), [...(byName.get(nameKey(j)) || []), j]);
  let added = 0;
  for (const f of found) {
    const { source, ...job } = f; for (const k of ['title', 'company', 'location']) if (typeof job[k] === 'string') job[k] = line(job[k]);
    if (job.description) job.description = clean(job.description);
    let old = byKey.get(urlKey(job.url));
    if (!old && nameKey(job)) {
      const twins = (byName.get(nameKey(job)) || []).filter((j) => !(j.direct && job.direct) && j.title && sameTitle(j.title, job.title) && placesMeet(j.location, job.location));
      old = twins.find((j) => job.location && j.location && [...words(j.location)].some((w) => words(job.location).has(w))) || twins[0];
    }
    if (!old) {
      old = { id: idOf(job.url), ...job, sources: [source], urls: [job.url], first_seen: now, last_seen: now };
      list[old.id] = old; added++;
      if (nameKey(old)) byName.set(nameKey(old), [...(byName.get(nameKey(old)) || []), old]);
    } else {
      const better = job.direct && !old.direct;
      for (const [k, v] of Object.entries(job)) if (v !== undefined && v !== '' && (better || old[k] === undefined || old[k] === '' || (old.board === job.board && k !== 'url'))) old[k] = v;
      old.sources = [...new Set([...old.sources, source])]; old.urls = [...new Set([...(old.urls || []), job.url])];
      old.last_seen = now; delete old.closed;
    }
    byKey.set(urlKey(job.url), old);
  }
  return added;
}

const reason = (e) => {
  const s = e?.status; const m = String(e?.message || e).split('\n')[0];
  if (s === 404 || s === 410 || /\b(404|410)\b/.test(m)) return 'gone';
  if (s === 429 || s === 401 || s === 403 || /\b(429|403|401)\b/.test(m) || e?.cfMitigated) return 'refused';
  if (/timed? ?out|abort/i.test(m)) return 'too slow';
  if (/fetch failed|ENOTFOUND|EAI_AGAIN|ECONN|network|socket/i.test(m)) return 'could not connect';
  return m.slice(0, 120);
};
const timed = (run, ms) => { let t; const c = new AbortController(); return Promise.race([run(c.signal), new Promise((_, no) => { t = setTimeout(() => { c.abort(); no(new Error('timed out')); }, ms); })]).finally(() => clearTimeout(t)); };

let running = null;
export const isSearching = () => Boolean(running);
export const stopSearch = () => { if (running) running.stop = true; return running?.done; };

// Starts a pass, or joins the one that is going. done resolves with the coverage.
export function startSearch({ minutes = Infinity, all = allBoards(need()), reader = readBoard, opener = readPosting, say = () => {} } = {}) {
  if (running) return running;
  const s = need();
  const free = lock('search');
  if (!free) throw new Error('Another search is running on this computer. get_jobs shows what it has found so far.');
  const run = running = { stop: false, started: Date.now(), checked: 0, found: 0 };
  run.done = sweep(run, s, { minutes, all, reader, opener, say }).finally(() => { free(); running = null; });
  return run;
}

async function sweep(run, s, { minutes, all, reader, opener, say }) {
  const end = run.started + minutes * 60000;
  const sig = sameSearch(s);
  let log = read('checked.json', { sig, boards: {} });
  // Dropping a title, or adding a narrower one, misses nothing on the boards already read.
  if (log.sig !== sig && covered(log.titles, s.titles)) log.sig = sig;
  log.titles = s.titles;
  if (log.sig !== sig) log = { sig, titles: s.titles, boards: Object.fromEntries(Object.entries(log.boards).filter(([, b]) => b.why === 'gone')) }; // new titles, so every live board counts again
  const due = (b) => { const r = log.boards[b.url]; return !r || Date.now() - r.at > waitFor(r); };
  const first = new Set(s.first_companies.map(company));
  const rank = (b) => { const r = log.boards[b.url]; return first.has(company(b.name)) || b.mine ? 0 : r?.fit ? 1 : !r ? 2 : 3; };
  const lanes = {};
  for (const b of all) if (due(b)) (lanes[b.lane || (b.feed ? 'feeds' : b.system)] ||= []).push(b);
  for (const l of Object.values(lanes)) l.sort((a, b) => rank(a) - rank(b) || (log.boards[a.url]?.at || 0) - (log.boards[b.url]?.at || 0));

  let found = []; let shut = []; const refused = {};
  const flush = () => {
    if (!found.length && !shut.length) return write('checked.json', log);
    const [f, g] = [found, shut]; found = []; shut = [];
    change('jobs.json', {}, (list) => {
      run.found += mergeJobs(list, f);
      // A job that has left its own board is closed.
      const live = new Map(g.map((x) => [x.board, x.keys]));
      for (const j of Object.values(list)) if (live.has(j.board) && !live.get(j.board).has(urlKey(j.url))) j.closed = Date.now();
    });
    write('checked.json', log);
  };
  const timer = setInterval(() => { flush(); say(run); }, 5000);
  const over = () => run.stop || Date.now() > end;

  try {
    await Promise.all(Object.entries(lanes).map(async ([lane, queue]) => {
      const worker = async () => {
        while (queue.length && !over() && !((refused[lane] || 0) >= GIVE_UP && lane !== 'feeds')) {
          const b = queue.shift(); const rec = { at: Date.now() };
          try {
            const r = await timed((signal) => reader(b, { wanted: (t) => titleFit(t, s.titles) > 0, signal }), TIMEOUT);
            const fit = r.jobs.filter((j) => titleFit(j.title, s.titles) > 0);
            Object.assign(rec, { ok: 1, n: r.jobs.length, ...(fit.length ? { fit: fit.length } : {}), ...(r.partial ? { partial: 1 } : {}) });
            found.push(...fit);
            // One empty answer can be a hiccup, so jobs are only closed on the second.
            if (!r.partial && !b.feed && (r.jobs.length || log.boards[b.url]?.n === 0)) shut.push({ board: b.url, keys: new Set(r.jobs.map((j) => urlKey(j.url))) });
            refused[lane] = 0;
          } catch (e) { rec.why = reason(e); refused[lane] = ['refused', 'could not connect'].includes(rec.why) ? (refused[lane] || 0) + 1 : 0; }
          log.boards[b.url] = rec; run.checked++;
        }
      };
      await Promise.all(Array.from({ length: lane === 'feeds' ? 6 : LANES[lane] || 6 }, worker));
    }));
  } finally { clearInterval(timer); flush(); }
  // Lists that ask OpenSubmit to stop are left alone for the rest of the pass, and the person is told.
  const stopped = Object.keys(refused).filter((l) => l !== 'feeds' && refused[l] >= GIVE_UP);
  write('coverage.json', { at: Date.now(), stopped });
  if (!over()) await readBest({ opener, stop: over });
  return coverage(all);
}

// Fills in the description of the best jobs whose list left it out, so they are scored on more than a title.
export async function readBest({ limit = 60, opener = readPosting, stop = () => false } = {}) {
  const todo = ranked().filter((j) => !j.description && !j.read_at).slice(0, limit);
  for (let i = 0; i < todo.length && !stop(); i += 4) await Promise.all(todo.slice(i, i + 4).map((j) => fillIn(j.id, opener)));
}
// The bare words of a page only count as a description if they name the job. Some pages show a list or a login instead.
const checkWords = (p, title) => { if (p?.page_words) { delete p.page_words; if (title && !fold(p.description).includes(fold(title).split(' ').slice(0, 4).join(' '))) delete p.description; } return p; };
export async function fillIn(id, opener = readPosting) {
  const job = read('jobs.json', {})[id];
  let p = null; try { p = job && checkWords(await opener(job.url), job.title); } catch (e) { if (reason(e) === 'gone') p = { closed: true }; }
  return change('jobs.json', {}, (list) => {
    const j = list[id]; if (!j) return null;
    j.read_at = Date.now();
    if (p?.url) { // a short link, now that we know where it goes
      const { url } = p; delete p.url;
      if (neverOpen(url) || checkLink(url).url === undefined) p = null; else { j.url = url; j.urls = [...new Set([...(j.urls || []), url])]; j.direct = true; }
    }
    if (p) { const { closed, ...rest } = p; if (rest.description) rest.description = clean(rest.description); for (const [k, v] of Object.entries(rest)) if (v && !j[k]) j[k] = v; if (closed) j.closed = Date.now(); }
    return j;
  });
}

// What the person's AI thought of a job counts more than the score worked out here, until the person wants something else.
const wishOf = (s) => crypto.createHash('sha1').update(JSON.stringify([s.wish, s.places, s.remote, s.levels, s.skills, s.years, s.min_salary])).digest('hex').slice(0, 12);
const judged = (j, sig) => (j.fit?.for === sig ? { score: j.fit.score, why: [j.fit.why], judged: true } : {});
export function judgeJobs({ jobs }) {
  const search = need(); const sig = wishOf(search); const unknown = []; let saved = 0;
  change('jobs.json', {}, (list) => {
    for (const { id, fit, why } of jobs) { if (!list[id]) { unknown.push(id); continue; } list[id].fit = { score: Math.round(Math.max(0, Math.min(100, fit))), why: String(why || '').slice(0, 300), for: sig }; saved++; }
  });
  const all = ranked({ search });
  return { saved, ...(unknown.length ? { not_on_the_list: unknown } : {}), good: all.filter((j) => j.judged && j.score >= cutoff(search)).length, not_judged_yet: all.filter((j) => !j.judged).length };
}

// The list as the person should see it: everything that fits, best first.
export function ranked({ search = need(), list = read('jobs.json', {}), now = Date.now() } = {}) {
  const years = yearsWorked(loadProfile()); const sig = wishOf(search);
  return Object.values(list).filter((j) => !j.closed && !ruleOut(j, search, now)).map((j) => ({ ...j, ...score(j, search, years, now), ...judged(j, sig), place: placeFit(j, search) })).sort((a, b) => b.score - a.score || (b.posted || 0) - (a.posted || 0));
}

// What was checked, what failed and what is still to do, source by source. Nothing is left out quietly.
export function coverage(all = allBoards(need())) {
  const log = read('checked.json', { boards: {} }); const last = read('coverage.json', { stopped: [] });
  const s = need(); const fresh = log.sig === sameSearch(s) || covered(log.titles, s.titles); const by = {};
  for (const b of all) {
    const key = b.feed ? b.name : b.system; const c = by[key] ||= { source: key, boards: 0, checked: 0, left: 0, failed: 0, closed_boards: 0, partly_read: 0, why: {} };
    const r = fresh ? log.boards[b.url] : undefined; c.boards++;
    if (!r || Date.now() - r.at > (r.why === 'gone' ? DEAD : 2 * AGAIN)) c.left++;
    else if (r.ok) { c.checked++; if (r.partial) c.partly_read++; } else if (r.why === 'gone') c.closed_boards++;
    else { c.failed++; c.why[r.why] = (c.why[r.why] || 0) + 1; }
  }
  const sources = Object.values(by).map((c) => {
    const why = Object.entries(c.why).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([w, n]) => `${w} (${n})`).join(', ');
    return { ...Object.fromEntries(Object.entries(c).filter(([k, v]) => k !== 'why' && (v || ['boards', 'checked', 'left'].includes(k)))), ...(why ? { why } : {}), ...(last.stopped.includes(c.source) ? { stopped: 'it kept refusing or could not be reached, so it was left alone until the next search' } : {}) };
  }).sort((a, b) => b.boards - a.boards);
  const sum = (k) => sources.reduce((n, x) => n + (x[k] || 0), 0);
  return { boards: sum('boards'), checked: sum('checked'), left: sum('left'), failed: sum('failed'), closed_boards: sum('closed_boards'), sources, not_covered: [alertsGap(), ...gaps(s)] };
}

// Adds jobs from a pasted LinkedIn alert email or from links, then looks for each one on the employer's own board.
export async function addFromFile(file) {
  if (!/\.(eml|mbox|txt)$/i.test(cleanPath(file))) throw new Error('Save the email as a .eml or .txt file first.');
  return addFromText(fs.readFileSync(cleanPath(file), 'utf8'));
}
export async function addFromText(text, { reader = readBoard, opener = readPosting, look = boardsOf } = {}) {
  const got = jobsFromText(text); const missing = [];
  // An email that lost its links when it was copied: only jobs found on the employer's own board have somewhere to apply.
  if (!got.some((j) => j.source === 'LinkedIn alert')) for (const j of jobsWithoutLinks(text)) {
    const hit = await findDirect([j], { reader, look });
    if (hit.length) got.push(...hit.map((x) => ({ ...x, source: j.source }))); else missing.push(`${j.title}, ${j.company} (${j.location})`);
  }
  const lost = missing.length ? { no_link: missing, message: "The email lost its links when it was copied, and the jobs under no_link were not found on the employer's own board. To keep them, save the email as a file and add that." } : {};
  if (!got.length) return { added: 0, ...(missing.length ? lost : { message: 'No jobs found in that text. If it is a LinkedIn alert, save the email as a file and add that: copying can lose its links.' }) };
  for (const j of got) if (!j.title && !neverOpen(j.url)) { try { const { closed, ...p } = checkWords(await opener(j.url), j.title) || {}; Object.assign(j, Object.fromEntries(Object.entries(p).filter(([, v]) => v))); if (closed) j.shut = true; } catch { /* the link itself is still worth keeping */ } }
  const direct = await findDirect(got, { reader, look });
  const ids = change('jobs.json', {}, (list) => {
    mergeJobs(list, [...direct, ...got.map(({ shut, ...j }) => j)]);
    const byKey = new Map(Object.values(list).flatMap((j) => j.urls.map((u) => [urlKey(u), j])));
    return got.map((j) => { const e = byKey.get(urlKey(j.url)); e.pasted = true; if (j.shut) e.closed = Date.now(); return e.id; });
  });
  const list = read('jobs.json', {}); const s = loadSearch();
  return { added: new Set(ids).size, ...lost, jobs: [...new Set(ids)].map((id) => { const j = list[id]; const out = s?.titles.length && j.title ? ruleOut(j, s) : null; return { id, title: j.title || 'unknown', company: j.company, url: j.url, ...(j.closed ? { closed: true } : {}), ...(out ? { does_not_fit: out } : {}), ...(j.direct ? {} : { open_yourself: true }) }; }) };
}
// Openings the person's AI found on the web by itself. Each page is opened to see that it is real and still there.
const RELISTS = /(^|\.)(simplyhired|talent|jooble|jobrapido|careerjet|adzuna|monster|careerbuilder|snagajob|lensa|jobleads|learn4good|jora|recruit)\.[a-z.]+$/i;
export async function addFound(jobs, { opener = readPosting } = {}) {
  const good = []; const refused = [];
  for (let i = 0; i < jobs.length; i += 4) {
    await Promise.all(jobs.slice(i, i + 4).map(async (job) => {
      const say = (why) => refused.push({ url: job.url, why });
      const link = checkLink(job.url); if (!link.url) return say(link.why);
      const mayOpen = !neverOpen(link.url); let p = {}; let note;
      if (mayOpen) try { p = checkWords(await opener(link.url), job.title) || {}; } catch (e) { if (reason(e) === 'gone') return say('this page does not exist'); note = `could not be opened here (${reason(e)})`; }
      if (p.closed) return say('this job is closed');
      const direct = mayOpen && !RELISTS.test(new URL(link.url).hostname);
      good.push({ note, url: link.url, title: (p.title || job.title).trim(), company: p.company || job.company, location: p.location || job.place || '', workplace: p.workplace, posted: p.posted, description: p.description || job.description, source: 'the web, by your AI', board: 'web', direct, picked: true, read_at: Date.now() });
    }));
  }
  const ids = change('jobs.json', {}, (list) => {
    mergeJobs(list, good.map(({ note, ...j }) => j));
    const byKey = new Map(Object.values(list).flatMap((j) => j.urls.map((u) => [urlKey(u), j])));
    return good.map((g) => { const e = byKey.get(urlKey(g.url)); e.picked = true; return e.id; });
  });
  const list = read('jobs.json', {}); const s = loadSearch();
  return {
    added: new Set(ids).size, ...(refused.length ? { refused } : {}),
    jobs: good.map((g, i) => { const j = list[ids[i]]; const out = s?.titles.length ? ruleOut(j, s) : null; return { id: j.id, title: j.title, ...(out ? { does_not_fit: out } : {}), ...(g.note ? { not_checked: g.note } : {}), ...(j.description ? {} : { no_description: true }), ...(j.direct ? {} : { open_yourself: true }) }; }),
  };
}
async function findDirect(jobs, { reader, look }) {
  const out = []; const seen = new Map();
  for (const j of jobs.filter((x) => !x.direct && x.company && x.title)) for (const b of look(j.company).slice(0, 3)) {
    if (!seen.has(b.url)) seen.set(b.url, timed((signal) => reader(b, { wanted: () => true, signal }), 45000).then((r) => r.jobs, () => []));
    out.push(...(await seen.get(b.url)).filter((x) => sameTitle(x.title, j.title) && placesMeet(x.location, j.location)));
  }
  return out;
}
