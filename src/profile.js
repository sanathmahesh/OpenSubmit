// Checks a profile before it is saved. The AI writes it from the resume; this catches what the AI got wrong,
// and nothing is saved until the person has seen it.
import fs from 'node:fs';
import { PROFILE_EXAMPLE, loadProfile, saveProfile } from './store.js';
import { cleanPath, readResume } from './resume.js';

const squash = (s) => String(s ?? '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const MONTHS = ['jan(?:uary)?', 'feb(?:ruary)?', 'mar(?:ch)?', 'apr(?:il)?', 'may', 'june?', 'july?', 'aug(?:ust)?', 'sept?(?:ember)?', 'oct(?:ober)?', 'nov(?:ember)?', 'dec(?:ember)?'];
const inText = (value, text) => {
  const d = /^(?:(\d\d)\/)?(\d{4})$/.exec(value);
  if (!d) {
    // "4.0" squashed is "40", which turns up by accident, so short and numeric values must stand on their own.
    if (/^[\d.,/ ]+$/.test(value) || squash(value).length < 4) return new RegExp(`(?<![\\p{L}\\p{N}])${value.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}]|\\.\\d)`, 'iu').test(text);
    return squash(text).includes(squash(value));
  }
  const year = `(?:${d[2]}|['’]${d[2].slice(2)})`;
  if (!d[1]) return new RegExp(`(?<!\\d)${year}(?!\\d)`).test(text);
  // "06/2024", "June 2024", "Jun. '24", "2024-06", and "May - Aug 2024", where the year is written once.
  const m = Number(d[1]); const name = `\\b${MONTHS[m - 1]}\\b`; const any = `(?:${MONTHS.join('|')})`;
  return new RegExp(`${name}[.,]?\\s*(?:\\d{1,2},?\\s*)?${year}|${name}\\.?\\s*[-–—]\\s*${any}\\.?,?\\s*${year}|(?<!\\d)0?${m}\\s*[/.-]\\s*(?:\\d{1,2}\\s*[/.-]\\s*)?(?:${d[2]}|${d[2].slice(2)})(?!\\d)|(?<!\\d)${d[2]}\\s*[/.-]\\s*0?${m}(?!\\d)`, 'i').test(text);
};

const tidyRow = (row, shape, where, problems) => {
  if (!row || typeof row !== 'object' || Array.isArray(row)) { problems.push(`${where} should be a set of named values`); return null; }
  const out = {};
  for (const [k, v] of Object.entries(row)) {
    if (!(k in shape)) { problems.push(`${where}: "${k}" is not something the profile keeps. Allowed: ${Object.keys(shape).join(', ')}`); continue; }
    if (k === 'current') { out[k] = v === true || /^(true|yes)$/i.test(String(v)); continue; }
    if (v != null && typeof v === 'object') { problems.push(`${where}: ${k} should be plain text`); continue; }
    out[k] = v == null ? '' : String(v).trim();
  }
  return out;
};

// Returns the cleaned profile, what must be fixed, and what the resume doesn't back up.
export async function checkProfile(input, old = {}) {
  const problems = []; const unsure = [];
  const { work: _w, education: _e, ...plain } = PROFILE_EXAMPLE;
  const { work, education, ...rest } = input || {};
  const p = { ...old, ...tidyRow(rest, plain, 'profile', problems) };
  for (const [key, rows] of [['work', work], ['education', education]]) {
    if (rows === undefined) continue;
    if (!Array.isArray(rows)) { problems.push(`${key} should be a list`); continue; }
    p[key] = rows.map((r, i) => tidyRow(r, PROFILE_EXAMPLE[key][0], `${key} ${i + 1}`, problems)).filter(Boolean);
  }
  for (const k of ['first_name', 'last_name', 'email']) if (!p[k]) problems.push(`${k} is missing. Ask the user.`);
  if (p.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(p.email)) problems.push(`email "${p.email}" doesn't look right`);

  const date = (v, where, re, format) => { if (v && !re.test(v)) problems.push(`${where} is "${v}". Write it as ${format}, or leave it blank if the resume doesn't say.`); };
  (p.work || []).forEach((w, i) => {
    const at = `work ${i + 1}`;
    if (!w.company || !w.title) problems.push(`${at} needs a company and a title`);
    if (/present|current|now/i.test(w.to || '')) problems.push(`${at}: for a job they still have, use "current": true and leave "to" blank`);
    else { date(w.to, `${at} to`, /^(0[1-9]|1[0-2])\/\d{4}$/, 'MM/YYYY'); if (w.current && w.to) problems.push(`${at} is marked current but also has an end date`); }
    date(w.from, `${at} from`, /^(0[1-9]|1[0-2])\/\d{4}$/, 'MM/YYYY');
  });
  (p.education || []).forEach((e, i) => {
    if (!e.school) problems.push(`education ${i + 1} needs a school`);
    for (const k of ['from', 'to']) date(e[k], `education ${i + 1} ${k}`, /^((0[1-9]|1[0-2])\/)?\d{4}$/, 'YYYY or MM/YYYY');
  });

  if (p.resume) {
    p.resume = cleanPath(p.resume);
    if (!fs.existsSync(p.resume)) problems.push(`there is no resume file at ${p.resume}`);
    else {
      try {
        const { text, links } = await readResume(p.resume);
        const all = `${text}\n${links.join('\n')}`;
        const look = (label, v) => { if (v && !inText(v, all)) unsure.push(`${label}: "${v.length > 90 ? `${v.slice(0, 90)}...` : v}"`); };
        for (const k of ['first_name', 'last_name', 'email', 'phone', 'address', 'city', 'zip', 'linkedin', 'github', 'website']) {
          if (k === 'phone') { const n = String(p[k] || '').replace(/\D/g, '').slice(-10); if (n && !all.replace(/\D/g, '').includes(n)) unsure.push(`phone: "${p[k]}"`); continue; }
          look(k, ['linkedin', 'github', 'website'].includes(k) ? String(p[k] || '').replace(/^(https?:\/\/)?(www\.)?/i, '') : p[k]);
        }
        (p.work || []).forEach((w, i) => {
          for (const k of ['title', 'company', 'location', 'from', 'to']) look(`work ${i + 1} ${k}`, w[k]);
          for (const line of (w.description || '').split('\n')) look(`work ${i + 1} description`, line.trim());
        });
        (p.education || []).forEach((e, i) => { for (const k of ['school', 'degree', 'field', 'gpa', 'from', 'to']) look(`education ${i + 1} ${k}`, e[k]); });
      } catch (e) { unsure.push(`could not compare with the resume: ${e.message}`); }
    }
  }
  return { profile: p, problems, not_in_resume: unsure };
}

export function describeProfile(p) {
  const when = (r) => [r.from, r.current ? 'now' : r.to].filter(Boolean).join(' to ') || 'no dates';
  const join = (...x) => x.filter(Boolean).join(', ');
  return [
    `Name: ${join([p.first_name, p.last_name].filter(Boolean).join(' '))}`,
    `Contact: ${join(p.email, p.phone) || '(blank)'}`,
    `Address: ${join(p.address, p.city, [p.state, p.zip].filter(Boolean).join(' '), p.country) || '(blank)'}`,
    `Links: ${join(p.linkedin, p.github, p.website) || '(none)'}`,
    `Resume: ${p.resume || '(none)'}`,
    '', `Work (${(p.work || []).length}):`,
    ...(p.work || []).flatMap((w) => [`- ${join(w.title, w.company, w.location)} (${when(w)})`, ...(w.description ? w.description.split('\n').map((l) => `    ${l}`) : [])]),
    '', `Education (${(p.education || []).length}):`,
    ...(p.education || []).map((e) => `- ${join([e.degree, e.field].filter(Boolean).join(' in '), e.school, e.gpa && `GPA ${e.gpa}`)} (${when(e)})`),
  ].join('\n');
}

// Saving takes two calls. The first one checks the profile and hands back what to show the person.
// The second only saves the exact profile that was shown.
export function profileSaver() {
  let shown = null;
  return async ({ profile, user_checked }) => {
    if (user_checked && !profile && !shown) return { saved: false, message: 'Nothing to save yet. Call save_profile with the profile first.' };
    if (profile) {
      const r = await checkProfile(profile, loadProfile() || {});
      const same = shown && JSON.stringify(shown) === JSON.stringify(r.profile);
      if (r.problems.length) { shown = null; return { saved: false, fix: r.problems, message: 'Fix these and call save_profile again. Never guess: leave it blank or ask the user.' }; }
      if (!user_checked || !same) {
        shown = r.profile;
        return {
          saved: false, show_user: describeProfile(r.profile),
          ...(r.not_in_resume.length ? { not_in_resume: r.not_in_resume } : {}),
          message: 'Not saved yet. Show the user all of show_user, point out anything in not_in_resume (it may be reworded, guessed or something they told you), and ask if it is right. After they say yes, call save_profile with only user_checked: true.',
        };
      }
    }
    saveProfile(shown); shown = null;
    return { saved: true };
  };
}
