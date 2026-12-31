// Turns an employer the person's AI found on the web into a job board OpenSubmit can read, now and in every later search.
import fs from 'node:fs';
import { checkLink, neverOpen, owner } from '../safety.js';
import { change, read } from './files.js';
import { fillIn, mergeJobs } from './find.js';
import { fold, ruleOut, titleFit } from './match.js';
import { boardsOf, openPage, readBoard, readPosting, urlKey } from './sources.js';
import { need } from './search.js';

const dir = new URL('../vendor/career-ops/providers/', import.meta.url);
const FEEDS = new Set(['himalayas', 'jobicy', 'jobspresso', 'nodesk', 'weworkremotely', 'pythonorg', 'startup-jobs', 'larajobs', 'a16z-speedrun-talent']);
let readers;
const load = () => (readers ||= Promise.all(fs.readdirSync(dir).filter((f) => /^[a-z0-9]/.test(f) && f.endsWith('.mjs') && !FEEDS.has(f.slice(0, -4))).map(async (f) => ({ system: f.slice(0, -4), p: (await import(new URL(f, dir))).default }))));

// Career sites on the employer's own address, known only by what the page loads.
const MARKS = [[/phenompeople\.com|phenompeople-assets/i, 'phenom'], [/talentbrew|radancy/i, 'radancy'], [/rmkcdn\.successfactors|jobs2web/i, 'successfactors']];
// Systems whose terms don't allow this, or that nobody gave permission for. See scripts/update-career-ops.mjs.
const LEFT_OUT = /(^|\.)(rippling\.com|rippling-ats\.com|bamboohr\.com|icims\.com|ultipro\.com|ukg\.net)$/i;

export async function boardAt(url, name) {
  for (const { system, p } of await load()) {
    let hit = null; try { hit = p?.detect?.({ name, careers_url: url }); } catch { /* not this one */ }
    if (hit) return { system, url, name, id: `${system} ${hit.url}`, mine: true };
  }
  return null;
}

// A careers page also links to partners. A board with a readable name in its address has to look like this employer's.
const NUMBERS_ONLY = new Set(['paylocity', 'oraclecloud', 'adp-myjobs', 'adp-workforcenow', 'taleobe', 'redrover', 'tenstreet', 'workstream', 'careerpuck', 'dover']);
export function looksLike(b, pageUrl) {
  if (NUMBERS_ONLY.has(b.system)) return true;
  const site = owner(new URL(pageUrl).hostname).split('.')[0]; const words = fold(b.name).split(' ');
  const u = new URL(b.url); const at = `${u.hostname}${u.pathname}`.toLowerCase().replace(/[^a-z0-9]/g, '');
  const marks = [site.replace(/[^a-z0-9]/g, ''), words.join(''), ...words.filter((w) => w.length > 3 && !/^(city|school|schools|health|system|hospital|group|services?|company|district|public|center|county|state|national|american|united|first)$/.test(w)), ...(words.length > 2 ? [words.map((w) => w[0]).join('')] : [])];
  return marks.some((m) => m.length > 2 && at.includes(m));
}

const CAREERS = /career|jobs?\b|job-|vacanc|opening|opportunit|employment|join|work-?(with|for|at)|hiring|recruit/i;
const linksOn = (html, base) => {
  const out = [];
  const add = (raw, words) => { try { const u = new URL(raw.replace(/&amp;/g, '&'), base); if (/^https?:$/.test(u.protocol)) { u.hash = /^#\//.test(u.hash) ? u.hash : ''; out.push({ url: u.href, words }); } } catch { /* not a link */ } };
  for (const [, u, words] of html.matchAll(/<a\b[^<>]*?href\s*=\s*["']([^"'<>]+)["'][^<>]*>([\s\S]{0,300}?)<\/a>/gi)) add(u, words.replace(/<[^<>]+>/g, ' '));
  for (const [, u] of html.matchAll(/<(?:iframe|script|form)\b[^<>]*?(?:src|action)\s*=\s*["']([^"'<>]+)["']/gi)) add(u, '');
  for (const [u] of html.replace(/\\\//g, '/').matchAll(/https:\/\/[^\s"'<>\\)]+/g)) add(u, '');
  return out;
};

// Looks at the link itself, then at what the page links to, then one step further into the employer's own site.
export async function findBoard(url, name, open = openPage) {
  let left = null; let other = null; const tried = new Set(); const queue = [url];
  for (let i = 0; i < queue.length && i < 5; i++) {
    const at = queue[i]; if (tried.has(at)) continue; tried.add(at);
    const now = await boardAt(at, name); if (now) return { board: now };
    let page; try { page = await open(at); } catch (e) { if (i === 0) return { why: `the page could not be opened (${String(e.message).split('\n')[0].slice(0, 100)})` }; continue; }
    const moved = page.url !== at && await boardAt(page.url, name); if (moved) return { board: moved };
    const links = linksOn(page.html, page.url); const seen = new Set();
    for (const { url: u } of links) {
      if (seen.has(u) || seen.size > 400) continue; seen.add(u);
      if (LEFT_OUT.test(new URL(u).hostname)) { left = new URL(u).hostname; continue; }
      if (neverOpen(u)) continue;
      const b = await boardAt(u, name); if (b && looksLike(b, page.url)) return { board: b }; if (b) other ||= u;
    }
    const mark = MARKS.find(([re]) => re.test(page.html));
    if (mark) { const u = mark[1] === 'radancy' ? links.find((l) => /\/search-jobs/.test(l.url) && owner(new URL(l.url).hostname) === owner(new URL(page.url).hostname))?.url : new URL(page.url).origin; if (u) return { board: { system: mark[1], url: u, name, id: `${mark[1]} ${u}`, mine: true } }; }
    if (i < 2) queue.push(...[...new Set(links.filter((l) => owner(new URL(l.url).hostname) === owner(new URL(page.url).hostname) && CAREERS.test(`${new URL(l.url).pathname} ${l.words}`) && !/\.(css|js|png|jpe?g|svg|pdf|ico|woff2?)(\?|$)/i.test(l.url)).map((l) => l.url))].filter((u) => !tried.has(u)).slice(0, 3));
  }
  if (other) return { why: `the page links to ${other}, which looks like another company's. If it is this employer's, send that link. If not` };
  return { why: left ? `its jobs are on ${left}, which OpenSubmit does not read automatically` : 'no job board OpenSubmit knows was found behind this page' };
}

const timed = (run, ms) => { let t; const c = new AbortController(); return Promise.race([run(c.signal), new Promise((_, no) => { t = setTimeout(() => { c.abort(); no(new Error('timed out')); }, ms); })]).finally(() => clearTimeout(t)); };
export async function addEmployers({ employers }, { reader = readBoard, open = openPage, look = boardsOf, opener = readPosting } = {}) {
  const s = need(); const out = [];
  const one = async ({ name, url }) => {
    const known = look(name);
    let list = known.slice(0, 3);
    if (!list.length) {
      if (!url) return { name, not_read: 'not on the list of employers. Find its careers page and send the link.' };
      const link = checkLink(url); if (!link.url) return { name, not_read: link.why };
      if (neverOpen(link.url)) return { name, not_read: 'this is not the employer\'s own page' };
      const f = await findBoard(link.url, name, open);
      if (!f.board) return { name, not_read: `${f.why}${/If not$/.test(f.why) ? ', look' : '. Look'} for its openings yourself and use add_jobs.` };
      list = [f.board];
    }
    const jobs = []; let failed = null; let partial = false;
    for (const b of list) try { const r = await timed((signal) => reader(b, { wanted: (t) => titleFit(t, s.titles) > 0, signal }), 60000); jobs.push(...r.jobs); partial ||= r.partial; } catch (e) { failed = String(e.message).split('\n')[0].slice(0, 120); }
    if (failed && !jobs.length) return { name, not_read: `its board on ${list[0].system} could not be read (${failed}). Look for its openings yourself and use add_jobs.` };
    // Only a board that was really read is kept for later searches.
    if (list[0].mine) change('my_boards.json', [], (mine) => { if (!mine.some((x) => x.id === list[0].id)) mine.push({ ...list[0], added: Date.now() }); });
    const fit = jobs.filter((j) => titleFit(j.title, s.titles) > 0);
    change('jobs.json', {}, (all) => { mergeJobs(all, fit); });
    const keys = new Set(fit.filter((j) => !ruleOut(j, s)).map((j) => urlKey(j.url)));
    // Lists often leave the description out, and without it nobody can judge the job.
    const bare = Object.values(read('jobs.json', {})).filter((j) => keys.has(urlKey(j.url)) && !j.description && !j.read_at).slice(0, 8);
    await Promise.all(bare.map((j) => fillIn(j.id, opener)));
    // The nearest titles that did not match, because they may be the same work under another name.
    const mine = new Set(fold([...s.titles, s.wish].join(' ')).split(' ').filter((w) => w.length > 3 && !/^(with|from|that|this|have|more|full|part|time|near|work|want|years?|associate|senior|manager)$/.test(w)));
    const near = (t) => fold(t).split(' ').filter((w) => mine.has(w) || mine.has(`${w}s`) || mine.has(w.replace(/s$/, ''))).length;
    const others = [...new Set(jobs.filter((j) => !titleFit(j.title, s.titles)).map((j) => j.title.slice(0, 80)))].sort((a, b) => near(b) - near(a));
    return { name, job_board: list.map((b) => b.url).join(' '), openings: jobs.length, that_fit: keys.size, ...(partial ? { only_partly_read: true } : {}), ...(others.length ? { some_other_titles: others.slice(0, keys.size ? 5 : 12) } : {}) };
  };
  const queue = [...employers];
  await Promise.all(Array.from({ length: 4 }, async () => { while (queue.length) { const e = queue.shift(); try { out.push(await one(e)); } catch (x) { out.push({ name: e.name, not_read: String(x.message).slice(0, 120) }); } } }));
  return { employers: out, message: 'Check that each job_board really belongs to that employer. If some_other_titles has names for the same work, add them with save_search and send that employer again. get_jobs has the jobs that fit.' };
}
export const myEmployers = () => read('my_boards.json', []).map((b) => b.name);
