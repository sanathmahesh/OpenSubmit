// Where jobs come from. The readers and the employer list are from career-ops (see src/vendor/career-ops/README.md).
import { checkLink, neverOpen } from '../safety.js';
import fs from 'node:fs';
import zlib from 'node:zlib';
import { canonicalJobKey } from '../vendor/career-ops/url-key.mjs';
import { decodeBase64Parts, linkedInJobsFromText, linkedInOffers } from '../vendor/career-ops/lib/linkedin-import.mjs';
import { makeHttpCtx } from '../vendor/career-ops/providers/_http.mjs';
import { classifyLiveness } from '../vendor/career-ops/liveness-core.mjs';
import { guardPosting } from '../vendor/career-ops/posting-guard.mjs';
import { extraFeeds, extraGaps, isExtra, readExtra, shortLink } from './extra.js';
import { read } from './files.js';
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
// Boards found on the web for this person come first, then the open feeds, then the big list.
export const allBoards = (search) => { const mine = read('my_boards.json', []); const seen = new Set(mine.map((b) => b.url)); return [...mine, ...feeds(search), ...boards().filter((b) => !seen.has(b.url))]; };
export const feeds = (search) => ['remoteok', 'remotive', 'weworkremotely', 'himalayas', 'hackernews', 'arbeitnow', 'jobicy', 'workingnomads', 'jobspresso', 'nodesk', '4dayweek', 'pythonorg', 'a16z-speedrun-talent', 'startup-jobs', 'cryptocurrencyjobs', 'larajobs', 'tiktok', 'goldman', 'epam', 'ibm', 'atlassian']
  .map((id) => ({ system: id, url: `feed:${id}`, name: label[id] || id[0].toUpperCase() + id.slice(1), feed: true, employer: EMPLOYER.includes(id) }))
  .concat(search.titles.map((t) => ({ system: 'amazon', url: `feed:amazon:${t.toLowerCase()}`, name: 'Amazon', feed: true, employer: true, entry: { amazon: { base_query: t } } })), extraFeeds(search));

// Places nobody can read this way (LinkedIn is in alerts.js), so the person knows what the list is missing.
export const gaps = (search) => [
  ...extraGaps(search),
  { source: 'Indeed, Glassdoor and ZipRecruiter', why: 'they have no open feed and block automated reading. Their jobs are only found on the employer\'s own board.' },
  { source: 'Employers on Rippling, BambooHR, iCIMS and UKG', why: 'left out because of terms of use or missing permission. Paste a link to add one.' },
];

const readers = {};
// Reads one board or feed. Returns { jobs, partial } or throws.
export async function readBoard(b, { wanted, signal } = {}) {
  if (isExtra(b)) return readExtra(b, makeHttpCtx(), { wanted });
  const provider = readers[b.system] ||= (await import(here(`providers/${b.system}.mjs`))).default;
  const entry = { name: b.name, ...(b.feed ? b.entry : { careers_url: b.url }), provider: b.system };
  const ctx = { ...makeHttpCtx(), info() {}, titleWanted: wanted, signal };
  const list = await provider.fetch(entry, ctx);
  if (!Array.isArray(list)) throw new Error('did not return a list of jobs');
  const direct = !b.feed || b.employer; // AppliTrack writes its page with a script, and bits of it can end up in a title
  return {
    partial: Boolean(list.truncated),
    jobs: list.filter((j) => j?.title && /^https?:\/\//.test(j.url || '')).map((j) => ({
      title: String(j.title).split("'); document.write(")[0].trim(), url: j.url, company: String((direct ? b.name : j.company) || j.company || '').trim(), location: String(j.location || '').trim(),
      ...(b.mine ? { local: true } : {}), workplace: j.workplaceType, country: j.country, posted: j.postedAt, salary: j.salary, description: j.description ? String(j.description).slice(0, 8000) : undefined,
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

// Every link in a pasted list, on any site, with the words next to it: on the same line, or alone on the line above.
export const looksLikeEmail = (text) => /^(content-type|mime-version|subject|from):/im.test(text) || /\bunsubscribe\b|\byour job alert\b|^view job:/im.test(text);
export function linksIn(text) {
  const out = []; let above = '';
  for (const line of String(text).split(/\r?\n/)) {
    const urls = [...line.matchAll(/(?:https?:\/\/|(?<![\w@./-])(?:www\.)?linkedin\.com\/)[^\s"'<>|]+/gi)].map(([m]) => (/^http/i.test(m) ? m : `https://${m}`).replace(m.includes('(') ? /[,.;!?\]*]+$/ : /[),.;!?\]*]+$/, '').replace(/&amp;/g, '&')).filter((u) => URL.canParse(u));
    const words = line.replace(/https?:\/\/\S+/g, '').trim();
    for (const url of urls) out.push({ url, line: urls.length > 1 ? '' : /\p{L}{2}/u.test(words) ? line : above });
    above = urls.length ? '' : line.trim() || above;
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

// Takes whole parts out of a page in one go. A pattern that searches for every closing tag can take hours on a page made to trip it.
export function cut(html, names) {
  const tags = [...html.matchAll(new RegExp(`<(/?)(${names})\\b`, 'gi'))]; const last = {};
  for (const t of tags) if (t[1]) last[t[2].toLowerCase()] = t.index;
  let out = ''; let at = 0; let open = null;
  for (const t of tags) {
    const name = t[2].toLowerCase();
    if (!open && !t[1] && last[name] > t.index) { out += `${html.slice(at, t.index)} `; open = name; } else if (open === name && t[1]) { const end = html.indexOf('>', t.index); at = end < 0 ? html.length : end + 1; open = null; }
  }
  return out + html.slice(at);
}
const noComments = (html) => { let out = ''; let at = 0; for (;;) { const a = html.indexOf('<!--', at); const b = a < 0 ? -1 : html.indexOf('-->', a); if (b < 0) return out + html.slice(at); out += `${html.slice(at, a)} `; at = b + 3; } };
const jobData = (html) => html.split(/<script\b/i).slice(1).map((s) => { const a = s.indexOf('>'); return /application\/ld\+json/i.test(s.slice(0, Math.max(a, 0))) ? s.slice(a + 1).split(/<\/script>/i)[0] : ''; }).filter(Boolean);
const plain = (html) => cut(String(html || '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&'), 'script|style').replace(/<br\s*\/?>|<\/(p|li|div|h\d)>/gi, '\n').replace(/<[^<>]+>/g, ' ').replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();
export { neverOpen };
// Hidden text and invisible letters can carry orders for an AI. They come out before any AI reads a description.
export const clean = (text) => (text ? guardPosting(String(text), 'text').clean.trim().slice(0, 8000) : text);

// Reads a page and follows it if it has moved, checking every address on the way.
export async function openPage(url, http = makeHttpCtx()) {
  for (let hop = 0; hop < 6; hop++) {
    const ok = checkLink(url); if (!ok.url) throw new Error(ok.why);
    if (neverOpen(ok.url)) throw new Error('OpenSubmit never opens this site');
    const r = await http.fetchResponse(ok.url, { redirect: 'manual', timeoutMs: 20000, headers: { accept: 'text/html' } }).catch((e) => { e.at = ok.url; throw e; });
    const to = r.status >= 300 && r.status < 400 && r.headers.get('location');
    if (!to) return { url: ok.url, html: await r.text() };
    url = new URL(to, ok.url).href;
  }
  throw new Error('the page kept sending us somewhere else');
}

// The job page's own description, for boards whose list leaves it out. Most job pages carry it for search engines.
export async function readPosting(url, open = openPage) {
  if (neverOpen(url)) return null;
  let got; try { got = await open(url); } catch (e) { if (shortLink(url) && e.at && !shortLink(e.at)) return { url: e.at }; throw e; } // where it goes is worth knowing even if that page can't be read
  const { url: at, html } = got;
  const moved = shortLink(url) && !shortLink(at) ? { url: at } : {};
  for (const block of jobData(html)) {
    let j; try { j = JSON.parse(block); } catch { continue; }
    const p = [j, ...(Array.isArray(j) ? j : []), ...(j?.['@graph'] || [])].find((x) => x && [].concat(x['@type']).includes('JobPosting'));
    if (!p) continue;
    const where = [].concat(p.jobLocation || []).map((l) => [l?.address?.addressLocality, l?.address?.addressRegion, l?.address?.addressCountry?.name || l?.address?.addressCountry].filter((x) => typeof x === 'string').join(', ')).filter(Boolean).join('; ');
    const until = Date.parse(p.validThrough); const posted = Date.parse(p.datePosted);
    return {
      ...moved, title: plain(p.title), company: plain(p.hiringOrganization?.name), location: where || undefined, description: plain(plain(p.description)).slice(0, 8000) || undefined,
      ...(p.jobLocationType === 'TELECOMMUTE' ? { workplace: 'remote' } : {}), ...(posted ? { posted } : {}), closed: Boolean(until && until < Date.now()),
    };
  }
  // No job data on the page. career-ops' check says if the words on it mean the job is closed. Too little text proves nothing.
  const v = classifyLiveness({ status: 200, requestedUrl: url, finalUrl: at, bodyText: plain(html) });
  if (v.result === 'expired' && v.code === 'expired_body') return { ...moved, closed: true };
  const words = bodyOf(html);
  return { ...moved, ...(words && (v.result === 'active' || v.code === 'no_apply_control') ? { description: words.slice(0, 8000), page_words: true } : {}) };
}
// The words of a page without its menus: everything from a few lines above the first real sentence. Nothing if there is none.
export function bodyOf(html) {
  const lines = plain(cut(noComments(html), 'nav|header|footer|noscript|select|svg|head')).split('\n').filter((l) => !/\bcookies?\b/i.test(l));
  const at = lines.findIndex((l) => l.length > 90); const text = at < 0 ? '' : lines.slice(Math.max(0, at - 12)).join('\n');
  return text.length > 400 ? text : '';
}
