// Lists that career-ops has no reader for: two sets of student and new-grad lists on GitHub, and two job searches
// that cover every kind of work but want a free key, which the person asks for in their own name.
import { read, write } from './files.js';
import { code, titleFit } from './match.js';

const raw = (repo, file) => `https://raw.githubusercontent.com/${repo}/HEAD/${file}`;
// Both allow reuse: vanshb03 is MIT, Zapply asks for credit and a link, which its name in found_on and the README give.
const LISTS = [
  { repo: 'vanshb03/New-Grad-2027', level: 'entry' }, { repo: 'vanshb03/Summer2027-Internships', level: 'intern' },
  { repo: 'zapplyjobs/New-Grad-Jobs-2027', level: 'entry', table: true }, { repo: 'zapplyjobs/Internships-2027', level: 'intern', table: true },
];
const ADZUNA = ['GB', 'US', 'AT', 'AU', 'BE', 'BR', 'CA', 'CH', 'DE', 'ES', 'FR', 'IN', 'IT', 'MX', 'NL', 'NZ', 'PL', 'SG', 'ZA'];
const ADZUNA_CALLS = 100; // a free key has a daily limit

export const keys = () => read('keys.json', {});
export const saveKey = (name, value) => { const k = keys(); if (value) k[name] = value; else delete k[name]; write('keys.json', k); };

export function extraFeeds(s) {
  const out = []; const k = keys(); const add = (system, id, name, more) => out.push({ system, url: `feed:${system}:${id}`, name, feed: true, ...more });
  if (!s.levels.length || s.levels.some((l) => ['intern', 'entry'].includes(l))) {
    for (const l of LISTS) if (!s.levels.length || s.levels.includes(l.level)) add('github', l.repo.toLowerCase(), `${l.table ? 'Zapply' : 'vanshb03'} on GitHub (${l.repo})`, { list: l });
  }
  const spots = s.remote === 'only' || !s.places.length ? [''] : s.places;
  const countries = s.countries.map(code).filter(Boolean);
  if (k.adzuna) {
    const all = countries.filter((c) => ADZUNA.includes(c)).flatMap((c) => spots.flatMap((p) => s.titles.map((t) => ({ c: c.toLowerCase(), p, t }))));
    for (const q of all.slice(0, ADZUNA_CALLS)) add('adzuna', `${q.c}|${q.p}|${q.t}`.toLowerCase(), 'Jobs by Adzuna', { q, lane: 'adzuna' });
  }
  if (k.usajobs && countries.includes('US')) for (const p of spots) for (const t of s.titles) add('usajobs', `${p}|${t}`.toLowerCase(), 'USAJOBS', { q: { p, t }, lane: 'usajobs' });
  return out;
}
export function extraGaps(s) {
  const k = keys(); const us = s.countries.map(code).includes('US');
  return [
    ...(k.adzuna ? [] : [{ source: 'Adzuna', why: 'it covers every kind of work in 19 countries, but needs a free key. The user can add one with "opensubmit source adzuna".' }]),
    ...(k.usajobs || !us ? [] : [{ source: 'USAJOBS', why: 'US government jobs need a free key. The user can add one with "opensubmit source usajobs".' }]),
  ];
}

const entity = (t) => t.replace(/&amp;/g, '&').replace(/<[^>]+>/g, ' ').replace(/\*\*/g, '').replace(/\s+/g, ' ').trim();
export function zapplyRows(md, now = Date.now()) {
  const out = [];
  for (const line of md.split('\n')) {
    const c = line.split(/(?<!\\)\|/); if (c.length < 8) continue;
    const url = /\((https:\/\/[^)\s]+)\)\s*$/.exec(c.at(-2).trim())?.[1]; const title = entity(c[2]); if (!url || !title) continue;
    const age = /(\d+)\s*(mo|m|h|d|w)\b/.exec(c[4]); const unit = { m: 6e4, h: 36e5, d: 864e5, w: 6048e5, mo: 2592e6 };
    const u = new URL(url); u.searchParams.delete('utm_source');
    out.push({ title, company: entity(c[1]), location: entity(c[3]), url: u.href, posted: age ? now - age[1] * unit[age[2]] : undefined, direct: true });
  }
  return out;
}
const vanshRows = (list) => list.filter((j) => j.active && j.is_visible !== false && /^https:/.test(j.url || '')).map((j) => ({
  title: String(j.title || '').trim(), company: String(j.company_name || '').trim(), location: (j.locations || []).join('; '), url: j.url, posted: j.date_posted ? j.date_posted * 1000 : undefined, direct: !shortLink(j.url),
}));
// This list hides the employer's address behind its own short links. The real one is looked up when the job is read.
export const shortLink = (url) => new URL(url).hostname === 'go.vansh.nyc';

const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
export const isExtra = (b) => ['github', 'adzuna', 'usajobs'].includes(b.system);
export async function readExtra(b, http, { wanted = () => true, pause = 2500 } = {}) {
  const tag = (jobs) => ({ partial: false, jobs: jobs.filter((j) => j.title && j.url).map((j) => ({ ...j, source: b.name, board: b.url })) });
  const big = { timeoutMs: 60000 };
  if (b.system === 'github') {
    const { repo, level, table } = b.list;
    const rows = table ? zapplyRows(await http.fetchText(raw(repo, 'README.md'), big)) : vanshRows(await http.fetchJson(raw(repo, '.github/scripts/listings.json'), big));
    if (!rows.length) throw new Error('the list has a new shape'); // a changed list must not look like an empty one
    return tag(rows.map((j) => ({ ...j, level })));
  }
  await wait(pause);
  if (b.system === 'adzuna') {
    const { app_id, app_key } = keys().adzuna; const { c, p, t } = b.q;
    const url = `https://api.adzuna.com/v1/api/jobs/${c}/search/1?${new URLSearchParams({ app_id, app_key, what: t, ...(p ? { where: p } : {}), results_per_page: '50', sort_by: 'date' })}`;
    const r = await http.fetchJson(url).catch((e) => { throw Object.assign(new Error(`Adzuna said ${e.status || 'nothing'}`), { status: e.status }); }); // the address holds the key, so it stays out of messages
    if (!Array.isArray(r.results)) throw new Error('did not return a list of jobs');
    const jobs = r.results.map((j) => ({ title: entity(j.title || ''), company: j.company?.display_name || '', location: j.location?.display_name || '', country: c.toUpperCase(), url: j.redirect_url, posted: Date.parse(j.created) || undefined, snippet: entity(j.description || ''), ...(j.salary_min && String(j.salary_is_predicted) !== '1' ? { salary: { min: j.salary_min, max: j.salary_max, currency: { us: 'USD', gb: 'GBP', ca: 'CAD', au: 'AUD' }[c] || '' } } : {}), direct: false, read_at: 1 }));
    return { ...tag(jobs.filter((j) => wanted(j.title))), partial: r.count > r.results.length };
  }
  const { email, key } = keys().usajobs;
  const r = await http.fetchJson(`https://data.usajobs.gov/api/Search?${new URLSearchParams({ PositionTitle: b.q.t, ...(b.q.p ? { LocationName: b.q.p } : {}), ResultsPerPage: '500' })}`, { headers: { 'User-Agent': email, 'Authorization-Key': key } });
  const items = r.SearchResult?.SearchResultItems; if (!Array.isArray(items)) throw new Error('did not return a list of jobs');
  return tag(items.map(({ MatchedObjectDescriptor: d }) => {
    const pay = d.PositionRemuneration?.find((x) => x.RateIntervalCode === 'PA');
    return { title: d.PositionTitle, company: d.OrganizationName || '', location: d.PositionLocationDisplay || '', country: 'US', url: d.PositionURI, posted: Date.parse(d.PublicationStartDate) || undefined, description: [d.UserArea?.Details?.JobSummary, d.QualificationSummary].filter(Boolean).join('\n').slice(0, 8000) || undefined, ...(pay ? { salary: { min: Number(pay.MinimumRange), max: Number(pay.MaximumRange), currency: 'USD' } } : {}), direct: false };
  }));
}

// True when every title now wanted was already covered by the titles the boards were last read with.
export const covered = (before, now) => Boolean(before?.length) && now.every((t) => titleFit(t, before) > 0);
