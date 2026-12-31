// Job links the person pastes. Every one is queued ahead of what the search finds, because they chose it themselves.
// A LinkedIn or Indeed link is never opened: the same job is looked up on the employer's own board instead.
import fs from 'node:fs';
import { checkLink, neverOpen } from '../safety.js';
import { cleanPath } from '../resume.js';
import { jobKey } from '../store.js';
import { everyApplication } from '../tracker/data.js';
import { change, read } from './files.js';
import { addFromText, fillMany, findDirect, mergeJobs, RELISTS } from './find.js';
import { boardsOf, linksIn, looksLikeEmail, readBoard, readPosting, urlKey } from './sources.js';

const MOST = 500; // links in one go
const tidy = (s) => s.replace(/^[\s\-*•\d.)]+(?=\p{L})/u, '').replace(/[\s:|,–-]+$/u, '').trim();
// What the link itself and the words around it say about the job. LinkedIn writes "title-at-company-123" in many links,
// and "Check out this job at Acme" when someone shares one.
export function hint(url, line = '') {
  const u = new URL(url); const slug = /\/jobs\/view\/([^/]+?)-\d{6,}/.exec(u.pathname)?.[1];
  if (slug) { const words = (x) => x.split('-').filter(Boolean).join(' '); let text = slug; try { text = decodeURIComponent(slug); } catch { /* as it is */ } const at = text.lastIndexOf('-at-'); if (at > 0) return { title: words(text.slice(0, at)), company: words(text.slice(at + 4)) }; }
  const said = tidy(line.replace(/https?:\/\/\S+/g, ' ').replace(/\s+/g, ' '));
  const shared = /\bjob at (.{2,80})$/i.exec(said); if (shared) return { company: tidy(shared[1]) };
  const both = /^(.{2,100}?) (?:at|@) (.{2,80})$/i.exec(said); return both ? { title: tidy(both[1]), company: tidy(both[2]) } : {};
}

// A list of links, or a job alert email. The email's jobs are only suggestions, so they are scored like any other.
export async function addPasted(text, o = {}) {
  if (looksLikeEmail(text)) return addFromText(text, o);
  const items = linksIn(text).map(({ url, line }) => ({ url, ...hint(url, line) }));
  return items.length ? addLinks(items, o) : addFromText(text, o);
}
export async function addPastedFile(file, o) {
  if (!/\.(eml|mbox|txt|csv|md)$/i.test(cleanPath(file))) throw new Error('Save the email as .eml, or the list of links as .txt, first.');
  return addPasted(fs.readFileSync(cleanPath(file), 'utf8'), o);
}

const within = (work, ms) => { let t; return Promise.race([work, new Promise((yes) => { t = setTimeout(yes, ms); })]).finally(() => clearTimeout(t)); };
export async function addLinks(items, { reader = readBoard, opener = readPosting, look = boardsOf, wait = 40000 } = {}) {
  const refused = []; const closed = []; const ask = []; const search = []; const several = []; const seen = new Set(); const good = []; const indirect = [];
  for (const i of items.slice(0, MOST)) {
    const link = checkLink(i.url); if (!link.url) { refused.push({ url: i.url, why: link.why }); continue; }
    const k = urlKey(link.url); if (seen.has(k)) continue; seen.add(k);
    (neverOpen(link.url) || RELISTS.test(new URL(link.url).hostname) ? indirect : good).push({ ...i, url: link.url });
  }
  // Put on the list first, so none is lost if the pages are slow. The rest of the reading happens when a job's turn comes.
  const at = Date.now(); let n = 0;
  const save = (jobs) => change('jobs.json', {}, (list) => {
    mergeJobs(list, jobs.map(({ from, ...j }) => ({ ...j, board: j.board || 'pasted', source: 'your links', direct: true })));
    const byKey = new Map(Object.values(list).flatMap((j) => (j.urls || [j.url]).map((u) => [urlKey(u), j])));
    return jobs.map((j) => { const e = byKey.get(urlKey(j.url)); if (j.from) e.urls = [...new Set([...e.urls, j.from])]; e.asked ??= at + n++ / 1000; return e.id; });
  });
  const ids = save(good.map((i) => ({ title: i.title || '', company: i.company || '', location: i.place || '', url: i.url })));

  const direct = async (i) => {
    let { title, company, place = '' } = i;
    if (!neverOpen(i.url) && !(title && company)) try { const p = await opener(i.url); if (!p?.page_words) { title ||= p?.title; company ||= p?.company; place ||= p?.location || ''; } } catch { /* asked for below */ }
    if (!title || !company) { ask.push({ url: i.url, ...(title ? { title } : {}), ...(company ? { company } : {}) }); return; }
    const hits = await findDirect([{ title, company, location: place }], { reader, look });
    const one = new Map(hits.map((h) => [urlKey(h.url), h]));
    if (one.size === 1) ids.push(...save([{ ...hits[0], from: i.url }]));
    else if (one.size) several.push({ url: i.url, title, company, openings: [...one.values()].slice(0, 8).map((h) => ({ url: h.url, place: h.location || 'not stated' })) });
    else search.push({ url: i.url, title, company, ...(place ? { place } : {}) });
  };
  const queue = [...indirect]; let late = false;
  const pages = async () => { const todo = ids.filter((id) => { const j = read('jobs.json', {})[id]; return j && !j.description && !j.read_at; }); for (let i = 0; i < todo.length && !late; i += 8) await fillMany(todo.slice(i, i + 8), opener); };
  await within(Promise.all([pages(), ...Array.from({ length: 4 }, async () => { while (queue.length && !late) await direct(queue.shift()); })]), wait);
  late = true;
  for (const i of indirect) if (![...ask, ...several, ...search].some((x) => x.url === i.url) && !Object.values(read('jobs.json', {})).some((j) => j.asked && j.urls.includes(i.url))) search.push({ url: i.url, ...(i.title ? { title: i.title } : {}), ...(i.company ? { company: i.company } : {}) });

  // Pasting a job that was passed over before means the person wants it after all.
  const apps = new Map(everyApplication().map((r) => [r.key, r.status])); const list = read('jobs.json', {}); const before = [];
  const mine = [...new Set(ids)].map((id) => list[id]);
  change('queue.json', {}, (q) => { for (const j of mine) if (['skipped', 'closed'].includes(q[j.id]?.state)) delete q[j.id]; });
  const handed = read('queue.json', {});
  const queued = mine.filter((j) => {
    if (j.closed) { closed.push({ title: j.title || 'unknown', url: j.url }); return false; }
    const was = handed[j.id]?.state || j.urls.map((u) => apps.get(jobKey(u))).find(Boolean); if (was) before.push({ title: j.title || 'unknown', url: j.url, state: was });
    return !was;
  });
  return {
    queued: queued.length,
    jobs: queued.slice(0, 60).map((j) => ({ id: j.id, title: j.title || 'the page did not say', ...(j.company ? { company: j.company } : {}), url: j.url })),
    ...(closed.length ? { closed } : {}), ...(before.length ? { already_started_or_sent: before } : {}), ...(refused.length ? { refused } : {}),
    ...(several.length ? { which_one: several } : {}), ...(search.length ? { find_on_the_web: search } : {}), ...(ask.length ? { ask_the_user: ask } : {}),
    ...(items.length > MOST ? { left_out: `Only the first ${MOST} links were taken. Send the rest again.` } : {}),
    message: [
      queued.length ? 'The queued jobs go first in next_job, whatever their score.' : '',
      several.length ? 'which_one: the employer has several openings with that title. Ask the user which place, then add that url with add_jobs and from_user.' : '',
      search.length ? "find_on_the_web: these can't be opened, and the job was not found on a board OpenSubmit knows. Search the web for the employer's own posting and add that url with add_jobs and from_user. If you can't find it, tell the user." : '',
      ask.length ? 'ask_the_user: OpenSubmit never opens these sites. Ask for the job title and the company, all in one message, then send them with the same url to add_jobs, with from_user.' : '',
    ].filter(Boolean).join(' '),
  };
}
