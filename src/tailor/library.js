// More than one resume: the person drops files in one folder, and the one that fits a job best is used for it.
// No AI here. Files are compared with the job post on this computer, and the person's own choice always wins.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { home, loadConfig, loadProfile, saveConfig } from '../store.js';
import { cleanPath, readResume } from '../resume.js';
import { tokens } from './claims.js';

const TYPES = /\.(pdf|docx|txt)$/i;
export const resumesFolder = () => { const d = path.join(home(), 'resumes'); fs.mkdirSync(d, { recursive: true, mode: 0o700 }); return d; };
const squash = (s) => String(s ?? '').normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

const seen = new Map(); // path -> what was read, until the file changes
async function open(file) {
  const st = fs.statSync(file); const stamp = `${st.mtimeMs}:${st.size}`;
  if (seen.get(file)?.stamp !== stamp) seen.set(file, { stamp, text: (await readResume(file)).text, hash: crypto.createHash('sha1').update(fs.readFileSync(file)).digest('hex') });
  return seen.get(file);
}
// Someone else's resume, dropped in by mistake, must never go out under this person's name.
const theirs = (text, p) => { const t = squash(text); return [p?.last_name && `${p.first_name}${p.last_name}`, p?.email].some((v) => v && t.includes(squash(v))); };

// Every resume there is: the one in the profile, then the folder. left_out says which files can't be used and why.
export async function library(profile = loadProfile()) {
  const resumes = []; const left_out = [];
  const add = async (file, main) => {
    const name = path.basename(file);
    try {
      const { text, hash } = await open(file);
      if (!main && profile && !theirs(text, profile)) { left_out.push({ name, why: 'your name and email are not in it' }); return; }
      const twin = resumes.find((r) => r.hash === hash); if (twin) { if (twin.main) twin.label = name; return; } // the copy's name may say what it is for
      resumes.push({ name: resumes.some((r) => r.name === name) ? `${name} (folder)` : name, file, text, hash, ...(main ? { main } : {}) });
    } catch (e) { left_out.push({ name, why: e.message.split('\n')[0] }); }
  };
  const main = profile?.resume ? cleanPath(profile.resume) : '';
  if (main && fs.existsSync(main)) await add(main, true);
  for (const f of fs.readdirSync(resumesFolder(), { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (f.name.startsWith('.') || f.name.startsWith('~$')) continue;
    if (!f.isFile()) { left_out.push({ name: f.name, why: 'it is a folder or a shortcut. Put the file itself here' }); continue; }
    if (!TYPES.test(f.name)) { left_out.push({ name: f.name, why: 'only PDF, .docx and .txt files work' }); continue; }
    await add(path.join(resumesFolder(), f.name));
  }
  return { resumes, left_out };
}
export const byName = (resumes, name) => {
  const bare = (s) => String(s ?? '').trim().toLowerCase(); const cut = (s) => bare(s).replace(TYPES, '');
  return resumes.find((r) => bare(r.name) === bare(name)) || resumes.find((r) => bare(r.label) === bare(name)) || resumes.find((r) => cut(r.name) === cut(name) || cut(r.label) === cut(name));
};

const NOT_A_ROLE = /^(resume|résumé|cv|final|new|old|latest|copy|draft|version|updated|general|main|v?\d+)$/i;
const wordsOf = (s) => tokens(s).filter((x) => x.kind === 'word' && !x.join && x.t.length > 1);
const roleWords = (r, p) => {
  const me = new Set(wordsOf([p?.first_name, p?.last_name].join(' ')).map((x) => x.t));
  return new Set([r.name, r.label].filter(Boolean).flatMap((n) => wordsOf(n.replace(/( \(folder\))?$/, '').replace(TYPES, '').replace(/([\p{Ll}])(\p{Lu})/gu, '$1 $2').replace(/[^\p{L}\p{N}+#]+/gu, ' ')))
    .filter((x) => !NOT_A_ROLE.test(x.show) && !me.has(x.t)).map((x) => x.t));
};
// Only words that some of the resumes have and others don't can tell them apart. The job's title counts most, then the file's own name.
export function rank(resumes, { job = '', posting = '' }, profile) {
  const title = new Set(wordsOf(job).map((x) => x.t)); const post = new Map(); const show = new Map();
  for (const x of wordsOf(`${job}\n${posting}`)) { post.set(x.t, (post.get(x.t) || 0) + 1); if (!show.has(x.t)) show.set(x.t, x.show); }
  const bags = resumes.map((r) => new Set(wordsOf(r.text).map((x) => x.t)));
  const average = bags.reduce((a, b) => a + b.size, 0) / (bags.length || 1) || 1;
  return resumes.map((r, i) => {
    const hits = [...bags[i]].filter((w) => post.has(w) && !bags.every((b) => b.has(w))).map((w) => [w, (title.has(w) ? 5 : 1) * (1 + Math.log2(post.get(w)))]).sort((a, b) => b[1] - a[1]);
    const role = [...roleWords(r, profile)].filter((w) => post.has(w));
    // A longer resume has more of everything, so length is evened out.
    const score = hits.reduce((a, [, s]) => a + s, 0) / Math.sqrt(Math.max(bags[i].size / average, 0.5)) + role.reduce((a, w) => a + (title.has(w) ? 25 : 3), 0);
    return { ...r, score: Math.round(score * 10) / 10, fits: [...new Set([...role, ...hits.map(([w]) => w)])].slice(0, 6).map((w) => show.get(w)) };
  }).sort((a, b) => b.score - a.score || Number(!!b.main) - Number(!!a.main));
}

// The choice for one application is a small file in its folder, so the tracker page can change it while Chrome is open.
const choiceFile = (dir) => path.join(dir, 'resume-choice.json');
export const choiceOf = (dir) => { try { return JSON.parse(fs.readFileSync(choiceFile(dir), 'utf8')); } catch { return null; } };
const keep = (dir, r, by, why) => { const c = { name: r.name, file: r.file, by, why }; fs.writeFileSync(choiceFile(dir), JSON.stringify(c, null, 2), { mode: 0o600 }); return c; };

// Called when a job is opened. With one resume there is nothing to choose, and everything works as it did before.
export async function chooseFor(log, job, posting) {
  const profile = loadProfile(); const { resumes } = await library(profile);
  const now = choiceOf(log.dir);
  if (now && fs.existsSync(now.file) && (now.by !== 'best fit' || log.rec.documents?.resume)) return now;
  if (!now && log.rec.documents?.resume) return null; // made earlier, when there was only one
  if (!resumes.length || (resumes.length === 1 && resumes[0].main)) { fs.rmSync(choiceFile(log.dir), { force: true }); return null; }
  const always = loadConfig().resume_choice; const mine = always && byName(resumes, always);
  if (mine) return keep(log.dir, mine, 'you', 'you chose it for every job');
  const [first, second] = rank(resumes, { job, posting }, profile);
  const close = second && first.score < second.score * 1.1;
  return keep(log.dir, first, 'best fit', `${first.fits.length ? `it matches ${first.fits.join(', ')}` : 'nothing in the job post tells them apart'}${close && first.fits.length ? `. ${second.name} is close` : ''}`);
}
export async function changeChoice(dir, name, by) {
  const { resumes } = await library(); const r = byName(resumes, name);
  if (!r) return { saved: false, message: `There is no resume called "${name}". There is: ${resumes.map((x) => x.name).join(', ') || 'none'}` };
  return { saved: true, choice: keep(dir, r, by, by === 'you' ? 'you chose it' : 'your AI thought it fits better') };
}

export async function addResume(file) {
  const from = cleanPath(file);
  if (!TYPES.test(from)) throw new Error('Resumes have to be a PDF, .docx or .txt file.');
  const real = fs.existsSync(from) ? fs.realpathSync(from) : from;
  if (path.relative(fs.realpathSync(home()), real).startsWith('..') && real.split(path.sep).some((x) => x.startsWith('.'))) throw new Error('Not from a hidden folder. Move the file somewhere else first.');
  const { text } = await readResume(real); const p = loadProfile();
  if (p && !theirs(text, p)) throw new Error('Your name and email are not in that file, so it may be someone else\'s. Nothing was added.');
  const to = path.join(resumesFolder(), path.basename(from));
  if (fs.existsSync(to) && !fs.readFileSync(to).equals(fs.readFileSync(real))) throw new Error(`There is already a different ${path.basename(to)} in the folder. Rename one of them.`);
  fs.copyFileSync(real, to); fs.chmodSync(to, 0o600);
  return path.basename(to);
}
export async function setAlways(name) {
  if (!name || /^best( fit)?$/i.test(name)) { saveConfig({ resume_choice: null }); return 'The best fit is picked for each job.'; }
  const { resumes } = await library(); const r = byName(resumes, name);
  if (!r) throw new Error(`There is no resume called "${name}". There is: ${resumes.map((x) => x.name).join(', ') || 'none'}`);
  saveConfig({ resume_choice: r.name }); return `${r.name} is used for every job from now on.`;
}
export async function overview(log) {
  const { resumes, left_out } = await library(); const always = loadConfig().resume_choice;
  const now = log && choiceOf(log.dir);
  return { folder: resumesFolder(), resumes: resumes.map((r) => ({ name: r.name, ...(r.main ? { in_profile: true } : {}) })), ...(left_out.length ? { cannot_use: left_out } : {}),
    for_each_job: always && byName(resumes, always) ? `always ${always}` : 'the best fit', ...(now ? { this_job: { using: now.name, chosen_by: now.by, why: now.why } } : {}) };
}
