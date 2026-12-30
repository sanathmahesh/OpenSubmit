// Where jobs come from. The readers and the employer list are from career-ops (see src/vendor/career-ops/README.md).
import fs from 'node:fs';
import zlib from 'node:zlib';
import { canonicalJobKey } from '../vendor/career-ops/url-key.mjs';
import { decodeBase64Parts, linkedInJobsFromText, linkedInOffers } from '../vendor/career-ops/lib/linkedin-import.mjs';
import { makeHttpCtx } from '../vendor/career-ops/providers/_http.mjs';
import { company } from './match.js';

const here = (p) => new URL(`../vendor/career-ops/${p}`, import.meta.url);
export const urlKey = (u) => canonicalJobKey(u) || String(u);

let rows; let names;
export const boards = () => (rows ||= zlib.gunzipSync(fs.readFileSync(here('boards.tsv.gz'))).toString('utf8').split('\n').map((l) => { const [system, url, name] = l.split('\t'); return { system, url, name }; }));
export const boardsOf = (name) => {
  if (!names) { names = new Map(); for (const b of boards()) { const k = company(b.name); if (k) names.set(k, [...(names.get(k) || []), b]); } }
  return names.get(company(name)) || [];
};

const label = { remoteok: 'Remote OK', weworkremotely: 'We Work Remotely', hackernews: 'Hacker News: Who is hiring', workingnomads: 'Working Nomads', '4dayweek': '4 Day Week', pythonorg: 'Python.org', 'a16z-speedrun-talent': 'a16z talent network', 'startup-jobs': 'Startup Jobs', cryptocurrencyjobs: 'Cryptocurrency Jobs', larajobs: 'LaraJobs', tiktok: 'TikTok', goldman: 'Goldman Sachs', epam: 'EPAM', ibm: 'IBM', nodesk: 'NoDesk' };
const EMPLOYER = ['tiktok', 'goldman', 'epam', 'ibm', 'atlassian', 'amazon'];
export const feeds = (search) => ['remoteok', 'remotive', 'weworkremotely', 'himalayas', 'hackernews', 'arbeitnow', 'jobicy', 'workingnomads', 'jobspresso', 'nodesk', '4dayweek', 'pythonorg', 'a16z-speedrun-talent', 'startup-jobs', 'cryptocurrencyjobs', 'larajobs', 'tiktok', 'goldman', 'epam', 'ibm', 'atlassian']
  .map((id) => ({ system: id, url: `feed:${id}`, name: label[id] || id[0].toUpperCase() + id.slice(1), feed: true, employer: EMPLOYER.includes(id) }))
  .concat(search.titles.map((t) => ({ system: 'amazon', url: `feed:amazon:${t.toLowerCase()}`, name: 'Amazon', feed: true, employer: true, entry: { amazon: { base_query: t } } })));

// Places nobody can read this way (LinkedIn is in alerts.js), so the person knows what the list is missing.
export const GAPS = [
  { source: 'Indeed, Glassdoor and ZipRecruiter', why: 'they have no open feed and block automated reading. Their jobs are only found on the employer\'s own board.' },
  { source: 'Employers on Rippling, BambooHR, iCIMS and UKG', why: 'left out because of terms of use or missing permission. Paste a link to add one.' },
];

const readers = {};
// Reads one board or feed. Returns { jobs, partial } or throws.
export async function readBoard(b, { wanted, signal } = {}) {
  const provider = readers[b.system] ||= (await import(here(`providers/${b.system}.mjs`))).default;
  const entry = { name: b.name, ...(b.feed ? b.entry : { careers_url: b.url }), provider: b.system };
  const ctx = { ...makeHttpCtx(), info() {}, titleWanted: wanted, signal };
  const list = await provider.fetch(entry, ctx);
  if (!Array.isArray(list)) throw new Error('did not return a list of jobs');
  const direct = !b.feed || b.employer;
  return {
    partial: Boolean(list.truncated),
    jobs: list.filter((j) => j?.title && /^https?:\/\//.test(j.url || '')).map((j) => ({
      title: String(j.title).trim(), url: j.url, company: String((direct ? b.name : j.company) || j.company || '').trim(), location: String(j.location || '').trim(),
      workplace: j.workplaceType, country: j.country, posted: j.postedAt, salary: j.salary, description: j.description ? String(j.description).slice(0, 8000) : undefined,
      source: b.feed ? b.name : b.system, board: b.url, direct,
    })),
  };
}

// Job links in a pasted email or list. LinkedIn links are written down but never opened.
const HOSTS = /(^|\.)(greenhouse\.io|lever\.co|ashbyhq\.com|myworkdayjobs\.com|myworkdaysite\.com|smartrecruiters\.com|workable\.com|icims\.com|bamboohr\.com|recruitee\.com|teamtailor\.com|breezy\.hr|applytojob\.com|jobvite\.com|paylocity\.com|personio\.(com|de)|join\.com|pinpointhq\.com|oraclecloud\.com|ultipro\.com|rippling\.com|successfactors\.(com|eu))$/i;
export function jobsFromText(text) {
  const body = decodeBase64Parts(String(text)); const out = [];
  for (const o of linkedInOffers(linkedInJobsFromText(body), body)) out.push({ title: o.title, url: o.url, company: o.company === 'LinkedIn' ? '' : o.company, location: o.location || '', source: 'LinkedIn alert', board: 'pasted', direct: false });
  for (const [m] of body.replace(/=\r?\n/g, '').replace(/&amp;/g, '&').matchAll(/https?:\/\/[^\s"'<>]+/g)) {
    let u; try { u = new URL(m.replace(/[),.;!?\]]+$/, '')); } catch { continue; }
    if (!(HOSTS.test(u.hostname) || u.searchParams.has('gh_jid')) || (u.pathname.length < 5 && !u.search)) continue;
    if (!out.some((j) => urlKey(j.url) === urlKey(u.href))) out.push({ title: '', url: u.href, company: '', location: '', source: 'pasted link', board: 'pasted', direct: true });
  }
  return out;
}

// Copying an email often drops its links. What is left is a title with "Company · Place" under it,
// which is enough to look for the job on the employer's own board.
export function jobsWithoutLinks(text) {
  if (!/linkedin|job alert/i.test(text)) return [];
  const lines = String(text).split(/\r?\n/).map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean); const out = [];
  lines.forEach((l, i) => {
    const m = /^(.{2,80}?) · (.{2,80})$/.exec(l); const title = lines[i - 1];
    if (!m || !title || title.length > 120 || title.includes(' · ') || /job alert|https?:|@|linkedin/i.test(title) || /linkedin|unsubscribe|https?:|\b(alumni|connections?)\b/i.test(l)) return;
    const way = /\((remote|hybrid|on-?site)\)/i.exec(m[2])?.[1].toLowerCase().replace('-', '');
    out.push({ title, company: m[1], location: m[2].replace(/\s*\((remote|hybrid|on-?site)\)/i, '').trim(), ...(way ? { workplace: way } : {}), source: 'LinkedIn alert', board: 'pasted', direct: false });
  });
  return out;
}

const plain = (html) => String(html || '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<br\s*\/?>|<\/(p|li|div|h\d)>/gi, '\n').replace(/<[^>]+>/g, ' ').replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();
export const neverOpen = (url) => /(^|\.)(linkedin|indeed|glassdoor|ziprecruiter)\.[a-z.]+$/i.test(new URL(url).hostname);
// The job page's own description, for boards whose list leaves it out. Most job pages carry it for search engines.
export async function readPosting(url) {
  if (neverOpen(url)) return null;
  const html = await makeHttpCtx().fetchText(url, { timeoutMs: 20000 });
  for (const [, block] of html.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    let j; try { j = JSON.parse(block); } catch { continue; }
    const p = [j, ...(Array.isArray(j) ? j : []), ...(j?.['@graph'] || [])].find((x) => x && [].concat(x['@type']).includes('JobPosting'));
    if (!p) continue;
    const where = [].concat(p.jobLocation || []).map((l) => [l?.address?.addressLocality, l?.address?.addressRegion, l?.address?.addressCountry?.name || l?.address?.addressCountry].filter((x) => typeof x === 'string').join(', ')).filter(Boolean).join('; ');
    const until = Date.parse(p.validThrough); const posted = Date.parse(p.datePosted);
    return {
      title: plain(p.title), company: plain(p.hiringOrganization?.name), location: where || undefined, description: plain(plain(p.description)).slice(0, 8000) || undefined,
      ...(p.jobLocationType === 'TELECOMMUTE' ? { workplace: 'remote' } : {}), ...(posted ? { posted } : {}), closed: Boolean(until && until < Date.now()),
    };
  }
  return {};
}
