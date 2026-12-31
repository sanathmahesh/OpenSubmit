// What the person is looking for. Set once, used by every search and every batch.
import { read, write } from './files.js';
import { STEPS } from './task.js';

export const SEARCH_EXAMPLE = {
  wish: '', // what the person said they want, in their own words. Their AI judges jobs against it.
  titles: ['Software Engineer'], // every word must be in the job's title; Developer counts as Engineer, Sr. as Senior
  not_titles: [], // skip a job if its title has any of these
  levels: [], // intern, entry, senior, lead, executive. Empty means any. A title with no level always passes.
  places: [], // cities, states or countries. Empty means anywhere.
  remote: 'yes', // yes, no or only
  countries: ['United States'], // where they can work remotely from
  skills: [], // from the resume; used to rank
  years: null, // years of experience; worked out from the profile if empty
  min_salary: null, // a year, in the currency below
  currency: 'USD',
  skip_if_says: [], // skip a job if its description has any of these words
  not_companies: [],
  first_companies: [], // looked up before the rest
  posted_within_days: null, // empty means any age; newer jobs score higher either way
  match_threshold: 70, // 0 to 100. Batches only take jobs at or above it, less what stretch allows.
  stretch: 'none', // none, some or far: how far below the match and the level they asked for to go
  daily_cap: null, // applications started in a day. Empty means no limit.
  company_cap: null, // applications to one company in 30 days. Empty means no limit.
};
const LEVELS = ['intern', 'entry', 'senior', 'lead', 'executive'];

// Stretching has an end: below LOWEST a job is another kind of work, and applying would only waste everyone's time.
const LOWEST = 40; const STRETCH = { none: 0, some: 15, far: 30 };
export const cutoff = (s) => Math.max(LOWEST, s.match_threshold - (STRETCH[s.stretch] || 0));

// The first versions saved limits of 10 a day and 2 a company that nobody had chosen. Those don't count.
const VERSION = 2;
export const loadSearch = () => {
  const saved = read('search.json', null); if (!saved) return null;
  const { version, ...s } = saved;
  if (!version) { if (s.daily_cap === 10) s.daily_cap = null; if (s.company_cap === 2) s.company_cap = null; }
  return { ...SEARCH_EXAMPLE, titles: [], ...s };
};

export function checkSearch(input, old = loadSearch() || { ...SEARCH_EXAMPLE, titles: [] }) {
  const s = { ...old }; const problems = [];
  for (const [k, v] of Object.entries(input || {})) {
    if (!(k in SEARCH_EXAMPLE)) { problems.push(`"${k}" is not a search setting. Use: ${Object.keys(SEARCH_EXAMPLE).join(', ')}`); continue; }
    const want = SEARCH_EXAMPLE[k];
    if (Array.isArray(want)) {
      const list = (Array.isArray(v) ? v : [v]).filter((x) => x != null).map((x) => String(x).trim()).filter(Boolean);
      if (k === 'levels') for (const l of list) if (!LEVELS.includes(l)) problems.push(`"${l}" is not a level. Use: ${LEVELS.join(', ')}`);
      s[k] = list;
    } else if (typeof want === 'number' || want === null) {
      const n = v === null || v === '' || v === 'none' ? null : Number(v);
      if (n === null ? want !== null : !Number.isFinite(n) || n < 0) { problems.push(`${k} should be a number`); continue; }
      s[k] = n;
    } else s[k] = String(v ?? '').trim().slice(0, k === 'wish' ? 2000 : 100);
  }
  if (!s.titles.length) problems.push('titles is empty. Ask the user what jobs they want.');
  if (!['yes', 'no', 'only'].includes(s.remote)) problems.push('remote should be yes, no or only');
  if (!(s.stretch in STRETCH)) problems.push('stretch should be none, some or far');
  if (input && 'match_threshold' in input && (s.match_threshold > 100 || s.match_threshold < LOWEST)) problems.push(`match_threshold goes from ${LOWEST} to 100`);
  for (const k of ['daily_cap', 'company_cap']) if (s[k] !== null && !(Number.isInteger(s[k]) && s[k] > 0)) problems.push(`${k} should be a whole number above 0, or empty for no limit`);
  return { search: s, problems };
}
export function saveSearch(input) {
  const r = checkSearch(input);
  if (r.problems.length) return { saved: false, problems: r.problems };
  write('search.json', { ...r.search, version: VERSION });
  return { saved: true, search: r.search, next: STEPS };
}
export const need = () => { const s = loadSearch(); if (!s?.titles.length) throw new Error('No search saved yet. Ask the user what jobs they want, then call save_search.'); return s; };
