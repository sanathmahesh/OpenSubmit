// Everything the user owns lives in one folder on their own computer.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { SECRET } from './signin.js';
import { isPersonal, needsPerson, norm } from './rules.js';
import { isJobSite } from './safety.js';
import { everyApplication } from './tracker/data.js';

export const home = () => process.env.OPENSUBMIT_HOME || path.join(os.homedir(), '.opensubmit');
const file = (n) => path.join(home(), n);
const readJson = (n, d) => { try { return JSON.parse(fs.readFileSync(file(n), 'utf8')); } catch (e) { if (e.code === 'ENOENT') return d; throw new Error(`Could not read ${file(n)}: ${e.message}`); } };
// Windows refuses for a moment to touch a file another program is reading or has just deleted, so try again for up to a second.
export const patient = (fn, windows = process.platform === 'win32') => {
  for (let i = 0; ; i++) {
    try { return fn(); } catch (e) { if (!windows || i >= 50 || !['EPERM', 'EACCES', 'EBUSY'].includes(e.code)) throw e; }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
  }
};
// Written next to the old file and then swapped in. Half a log would make a sent application look like it never was.
const writeJson = (p, v) => {
  fs.mkdirSync(path.dirname(p), { recursive: true, mode: 0o700 });
  const tmp = `${p}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(v, null, 2), { mode: 0o600 });
  patient(() => fs.renameSync(tmp, p));
};

export const PROFILE_EXAMPLE = {
  first_name: '', last_name: '', email: '', phone: '',
  address: '', city: '', state: '', zip: '', country: 'United States of America',
  linkedin: '', github: '', website: '',
  resume: '/full/path/to/resume.pdf',
  work: [{ title: '', company: '', location: '', from: 'MM/YYYY', to: 'MM/YYYY', current: false, description: '' }],
  education: [{ school: '', degree: '', field: '', gpa: '', from: 'YYYY', to: 'YYYY' }],
};
// Passwords and one-time codes are never listed as a question or kept in the profile.
export const isSecret = (f) => ['text', 'search'].includes(f.type) && f.label.length < 80 && SECRET.test(f.label);
// Takes passwords and personal facts (gender, race, date of birth ...) out of a profile, at any depth.
const strip = (v) => {
  if (Array.isArray(v)) return v.map(strip);
  if (!v || typeof v !== 'object') return v;
  const name = (k) => k.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ');
  return Object.fromEntries(Object.entries(v).filter(([k]) => !SECRET.test(name(k)) && !isPersonal(name(k))).map(([k, x]) => [k, strip(x)]));
};
export const loadProfile = () => strip(readJson('profile.json', null));
export const saveProfile = (p) => writeJson(file('profile.json'), strip(p));
// Which company accounts exist. Passwords are never in here: they are in the computer's keychain.
export const loadAccounts = () => readJson('accounts.json', {});
export const saveAccounts = (a) => writeJson(file('accounts.json'), a);

export const loadConfig = () => ({ auto_submit: false, auto_login: false, ...readJson('config.json', {}) });
export const saveConfig = (c) => writeJson(file('config.json'), { ...loadConfig(), ...c });

// Remembers answers to ordinary questions so nobody is asked twice.
// Sensitive questions are never remembered.
// Nor are answers that are only true for one company, such as "Have you worked here before?".
const ONE_JOB = /\b(here|us|our|this (job|role|position|company|team|opening|opportunity))\b|\b(worked|employed|interviewed|applied)\b.*\b(at|by|for|with|before|previously)\b|\bwhy\b.*\b(want|interested|join|work|apply)|cover letter/i;
export const savedAnswer = (f) => (needsPerson(f) || ONE_JOB.test(f.label) ? undefined : readJson('answers.json', {})[norm(f.label)]);
export const rememberAnswer = (f, value) => {
  if (needsPerson(f) || isSecret(f) || ONE_JOB.test(f.label) || value === '' || value == null) return;
  const a = readJson('answers.json', {});
  a[norm(f.label)] = value;
  writeJson(file('answers.json'), a);
};

// One folder per application: exactly what was asked, what was answered and who answered it.
const slug = (s) => norm(s).replace(/ /g, '-').slice(0, 60) || 'job';
export const jobKey = (url) => {
  const u = new URL(url);
  let p = u.pathname.replace(/\/(apply(\/.*)?|application)\/?$/i, '').replace(/\/$/, '');
  // The same Workday job has several links: with or without a language, and under /job/ or /details/.
  if (/\.myworkday(jobs|site)\.com$/i.test(u.host)) p = p.replace(/^\/[a-z]{2}-[a-z]{2}(?=\/)/i, '').replace(/\/(job|details)\/(.*\/)?/i, '/job/');
  const gh = u.host.endsWith('greenhouse.io') && p.match(/^\/([^/]+)\/jobs\/(\d+)/);
  if (gh) return `greenhouse.io/${gh[1]}/jobs/${gh[2]}`; // the old and new Greenhouse addresses are the same job
  // Greenhouse forms shown inside a company's own page are only told apart by a number in the link.
  const inside = /\/embed\/job_app/.test(u.pathname) && u.searchParams.get('token');
  if (inside && u.host.endsWith('greenhouse.io') && /^[\w-]+$/.test(u.searchParams.get('for') || '')) return `greenhouse.io/${u.searchParams.get('for')}/jobs/${inside}`;
  const id = u.searchParams.get('gh_jid') || inside;
  if (id || isJobSite(u.hostname)) return u.host + p + (id ? `?${id}` : '');
  // On any other site the job may only be named in the rest of the link, so keep that, without the "where did you come from" parts.
  const rest = [...u.searchParams].filter(([k]) => !/^(utm_.*|gh_src|source|src|ref|referr?er|fbclid|gclid|lang|locale|token)$/i.test(k)).map(([k, v]) => `${k}=${v}`).sort().join('&');
  return u.host + p + (rest ? `?${rest}` : '') + (/^#!?\//.test(u.hash) ? u.hash : '');
};

export class AppLog {
  constructor(url, title) {
    const stamp = new Date().toISOString().slice(0, 10);
    const before = listApplications().find((r) => r.key === jobKey(url)); // carry on in the same folder on another day
    this.dir = before?.dir || path.join(home(), 'applications', `${stamp}-${slug(new URL(url).host.split('.')[0])}-${slug(title)}-${crypto.createHash('sha1').update(jobKey(url)).digest('hex').slice(0, 6)}`);
    this.rec = readJsonAt(path.join(this.dir, 'application.json')) || {
      job: title, url, key: jobKey(url), started: new Date().toISOString(), status: 'started', pages: {}, events: [],
    };
    this.save();
  }
  // The same job under another address, such as the Workday page behind a company's own.
  alsoAt(url) { const k = jobKey(url); if (k !== this.rec.key && !(this.rec.also ||= []).includes(k)) { this.rec.also.push(k); this.save(); } }
  save() { writeJson(path.join(this.dir, 'application.json'), this.rec); }
  event(what, detail) { this.rec.events.push({ at: new Date().toISOString(), what, ...(detail ? { detail } : {}) }); this.save(); }
  page(step, fields, who) {
    const old = Object.fromEntries((this.rec.pages[step || 'form'] || []).map((x) => [x.question, x]));
    this.rec.pages[step || 'form'] = fields.map((f) => (
      // For a tick box like "I have a disability", even ticked or not is the answer.
      f.type === 'checkbox' && isPersonal(f) && (f.value || !f.required) ? { question: f.id, answer: '[personal, not saved]', answered_by: 'not saved' } : {
      question: f.id,
      answer: isPersonal(f) && f.value ? '[answered, not saved]' : f.value,
      answered_by: f.value ? who[f.id] || (old[f.id]?.answer === f.value && old[f.id].answered_by) || 'you, or already on the page' : 'left blank',
      ...(f.required ? { required: true } : {}),
      }));
    this.save();
  }
  status(s) { this.rec.status = s; this.rec[`${s}_at`] = new Date().toISOString(); this.save(); }
}
const readJsonAt = (p) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } };

export const listApplications = () => {
  const d = path.join(home(), 'applications');
  if (!fs.existsSync(d)) return [];
  return fs.readdirSync(d).sort().reverse().map((n) => ({ dir: path.join(d, n), ...readJsonAt(path.join(d, n, 'application.json')) })).filter((r) => r.key);
};
const sameJob = (r, url) => r.key === jobKey(url) || (r.also || []).includes(jobKey(url));
// Submit was pressed but no confirmation was seen. Never press it again without the person looking.
export const maybeSubmitted = (url) => everyApplication().find((r) => sameJob(r, url) && r.status === 'unclear');
// Counts the ones the person says they sent themselves.
export const alreadySubmitted = (url) => everyApplication().find((r) => sameJob(r, url) && r.status === 'submitted');

// Looks for things worth a second look across every application.
export const checkLog = () => {
  const problems = [];
  const byQuestion = {};
  for (const r of listApplications()) {
    for (const f of Object.values(r.pages).flat()) {
      if (f.required && !f.answer) problems.push(`${r.job}: "${f.question}" was required but is blank`);
      if (!f.answer || f.answer.startsWith('[')) continue;
      const q = norm(f.question);
      ((byQuestion[q] ||= {})[norm(f.answer)] ||= []).push({ job: r.job, q: f.question, a: f.answer });
    }
  }
  for (const v of Object.values(byQuestion)) {
    const kinds = Object.values(v);
    if (kinds.length > 1) problems.push(`"${kinds[0][0].q}" got different answers: ${kinds.map((k) => `"${k[0].a.slice(0, 60)}" (${k[0].job})`).join(' vs ')}`);
  }
  return problems;
};
