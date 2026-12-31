// Turns the person's own resume into one for this job.
// It starts from every line of the original. The AI can only reword a line, move it up, or leave it out, by its id.
// Names, dates, titles, employers and schools come from the saved profile, so the AI never gets to touch them.
import { checkLine, tokens } from './claims.js';

const BULLET = /^\s*(?:[•●▪◦‣∙·*–—-]|o(?=\s))\s*/;
const YEAR = /\b(19|20)\d\d\b/;
const HEAD = [
  ['work', /^((work|professional|relevant|employment|industry|other)\s+)*(experience|employment|history)( history)?$/i],
  ['education', /^education( (and|&) .*)?$|^academic background$/i],
  ['summary', /^((professional|career|executive) )?(summary|profile|objective)$|^about( me)?$/i],
  // Each line stands on its own.
  ['list', /^((technical|core|key|other|relevant|professional|computer) )*(skills?|competenc(y|ies)|technologies|tools|languages|certifications?|licen[sc]es|awards?|honou?rs|coursework|courses|interests|hobbies)(( (and|&)|,|\/) .*)?$/i],
  // A title with lines under it.
  ['entries', /^((personal|selected|academic|side|key|open[- ]source|research|relevant) )*(projects?|publications?|research|volunteer(ing)?( (work|experience))?|leadership( experience)?|activities|extracurriculars?( activities)?|community( service)?|patents?|presentations?|talks)(( (and|&)|,|\/) .*)?$/i],
];
const heading = (l) => { const t = l.replace(/[:\s]+$/, '').trim(); return t.length < 60 && !YEAR.test(t) ? HEAD.find(([, re]) => re.test(t))?.[0] : undefined; };
const bare = (l) => l.replace(BULLET, '').trim();

// Long lines come out of a PDF in pieces. A piece that goes on in small letters belongs to the line above.
const join = (lines) => {
  const out = [];
  for (const l of lines) {
    const prev = out.at(-1);
    if (prev && !BULLET.test(l) && !heading(l) && !heading(prev) && /^[\p{Ll}\d(&]/u.test(l) && prev.length > 50 && !/[.!?]$/.test(prev)) out[out.length - 1] = `${prev} ${l.trim()}`;
    else out.push(l.trim());
  }
  return out;
};
const bag = (s) => new Set(tokens(s).filter((x) => x.kind !== 'break' && !x.join).map((x) => x.t));
const covered = (line, words) => { const mine = [...bag(line)]; return mine.length === 0 || mine.filter((w) => words.has(w)).length >= mine.length * 0.8; };
const squash = (s) => String(s ?? '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

// Another resume than the one in the profile has its own lines under each job. They are only used when every line
// under Experience clearly belongs to a job in the profile. Otherwise a line could end up under the wrong employer.
export function jobsIn(lines, jobs) {
  const from = lines.findIndex((l) => heading(l) === 'work');
  if (from < 0) return { why: 'it has no Experience heading' };
  const end = lines.findIndex((l, i) => i > from && heading(l)); const W = lines.slice(from + 1, end < 0 ? undefined : end);
  const marks = W.some((l) => BULLET.test(l)); const has = (i, v) => i >= 0 && i < W.length && !BULLET.test(W[i]) && v && squash(W[i]).includes(squash(v));
  const near = (i, test) => [i, i + 1, i - 1].find(test); const owner = new Map(); const starts = [];
  for (const j of jobs) {
    const i = W.findIndex((_, k) => has(k, j.company) && !owner.has(k) && near(k, (n) => has(n, j.title) && !owner.has(n)) !== undefined);
    if (i < 0) { if (W.some((_, k) => has(k, j.company) && !owner.has(k))) return { why: `it describes ${j.company} differently from the profile` }; continue; }
    const t = near(i, (n) => has(n, j.title) && !owner.has(n)); const span = [Math.min(i, t), Math.max(i, t)];
    // Dates and the place are sometimes on a line of their own.
    for (const n of [span[1] + 1, span[0] - 1]) if (W[n] && !BULLET.test(W[n]) && !owner.has(n) && W[n].length < 60 && (has(n, j.location) || /^[\p{L}.,\s]*\b(19|20)\d\d\b[\s\p{L}\d.,/–—-]*$/u.test(W[n]))) { span[0] = Math.min(span[0], n); span[1] = Math.max(span[1], n); }
    for (let k = span[0]; k <= span[1]; k++) owner.set(k, j.id);
    starts.push({ job: j, from: span[0], to: span[1] });
  }
  starts.sort((a, b) => a.from - b.from);
  if (!starts.length || starts[0].from > 0) return { why: 'it lists a job that is not in the profile' };
  const out = [];
  for (const [n, s] of starts.entries()) {
    const own = W.slice(s.to + 1, starts[n + 1]?.from); const mine = [];
    for (const l of own) {
      if (marks && !BULLET.test(l)) { if (!mine.length || YEAR.test(l) || l.length < 25) return { why: 'it lists a job that is not in the profile, or its lines could not be told apart' }; mine[mine.length - 1] += ` ${l}`; } // the rest of a long line
      else if (!marks && YEAR.test(l)) return { why: 'it lists a job that is not in the profile, or its lines could not be told apart' };
      else mine.push(bare(l));
    }
    out.push({ ...s.job, lines: mine.map((text, i) => ({ id: `${s.job.id}.${i + 1}`, text })) });
  }
  return { jobs: out };
}

// The original resume as blocks of lines, each with an id. Also says what could not be placed, so nothing goes missing quietly.
export function outline(profile, text, { other = false } = {}) {
  const all = join(text.split('\n').filter((x) => x.trim()));
  let jobs = (profile.work || []).filter((w) => w.company).map((w, i) => ({
    id: `w${i + 1}`, title: w.title, company: w.company, location: w.location, from: w.from, to: w.current ? 'Present' : w.to,
    lines: (w.description || '').split('\n').map(bare).filter(Boolean).map((t, j) => ({ id: `w${i + 1}.${j + 1}`, text: t })),
  }));
  if (other) { const own = jobsIn(all, jobs); if (own.why) throw new Error(`This resume can't be reworded, because ${own.why}. Send it as it is with use_original, or add what is missing to the profile.`); jobs = own.jobs; }
  const schools = (profile.education || []).filter((e) => e.school && (!other || squash(text).includes(squash(e.school)))).map((e, i) => ({ id: `e${i + 1}`, ...e, lines: [] }));
  const known = bag([JSON.stringify(profile, (k, v) => (k === 'resume' ? undefined : v)), 'LinkedIn GitHub Website Portfolio Phone Email Present GPA'].join(' ').replace(/["{}[\]:,]|\\n/g, ' '));
  const sections = []; const not_placed = []; const order = [];
  let now = 'top'; let sec = null; let school = null;
  for (const l of all) {
    const kind = heading(l);
    if (kind) {
      now = kind; sec = null;
      if (!order.includes(kind)) order.push(kind);
      if (kind !== 'work' && kind !== 'education') { sec = { id: `s${sections.length + 1}`, kind, title: l.replace(/[:\s]+$/, ''), entries: [] }; sections.push(sec); }
      continue;
    }
    if (sec) {
      const mark = BULLET.test(l); const n = sec.entries.reduce((a, e) => a + e.lines.length + (e.title ? 1 : 0), 0) + 1;
      const line = { id: `${sec.id}.${n}`, text: bare(l) };
      if (sec.kind === 'entries' && !mark) sec.entries.push({ title: line, lines: [] });
      else { if (!sec.entries.length) sec.entries.push({ lines: [] }); sec.entries.at(-1).lines.push(line); sec.marks ||= mark; }
      continue;
    }
    if (now === 'work' && other) continue; // every line there already has its place
    if (now === 'education') {
      school = schools.find((s) => squash(l).includes(squash(s.school))) || school;
      if (!covered(l, known)) { if (school) school.lines.push({ id: `${school.id}.${school.lines.length + 1}`, text: bare(l) }); else not_placed.push(bare(l)); }
    } else if (!covered(l, known)) not_placed.push(bare(l));
  }
  // Without bullet marks there is no telling a project's title from the lines under it, so those keep their order and stay together.
  for (const s of sections) if (s.kind === 'entries' && !s.marks) { s.fixed = true; s.entries = [{ lines: s.entries.flatMap((e) => [...(e.title ? [e.title] : []), ...e.lines]) }]; }
  const educationFirst = order.includes('education') && order.includes('work') && order.indexOf('education') < order.indexOf('work');
  return { jobs, schools, sections: sections.filter((s) => s.entries.length), not_placed, educationFirst };
}

const linesOf = (o) => [...o.jobs.flatMap((j) => j.lines), ...o.schools.flatMap((s) => s.lines), ...o.sections.flatMap((s) => s.entries.flatMap((e) => e.lines))];
export const allLines = (o) => new Map(linesOf(o).map((l) => [l.id, l.text]));

// Applies what the AI asked for. Every reworded line is checked against its own original.
// With settle on, a line that fails keeps its original words instead of being sent back.
export function applyEdits(o, edits = {}, { mode = 'full', settle = false } = {}) {
  const { rewrites = {}, first = [], leave_out = [], summary = [] } = edits;
  const lines = allLines(o); const fix = []; const now = new Map(); const kept = [];
  const titles = new Map(o.sections.flatMap((s) => s.entries.filter((e) => e.title).map((e) => [e.title.id, e])));
  const blocks = new Set(o.sections.map((s) => s.id));
  const refuse = (id, why) => (settle ? kept.push({ id, why }) : fix.push({ id, why }));
  for (const [id, raw] of Object.entries(rewrites)) {
    const was = lines.get(id); const text = bare(String(raw));
    if (was === undefined) { refuse(id, titles.has(id) || blocks.has(id) || /^[we]\d+$/.test(id) ? 'titles and headings stay as they are' : 'there is no line with this id'); continue; }
    if (text === was) continue;
    if (mode !== 'full') { refuse(id, 'the user only allows moving lines and leaving them out, not rewording'); continue; }
    const why = checkLine(text, was);
    if (why.length) refuse(id, why.join('; ')); else now.set(id, text);
  }
  const fixed = new Set(o.sections.filter((s) => s.fixed).flatMap((s) => s.entries[0].lines.map((l) => l.id)));
  const exists = (id) => lines.has(id) || titles.has(id) || blocks.has(id);
  for (const id of [...first, ...leave_out]) {
    if (!exists(id)) refuse(id, 'there is no line with this id');
    else if (fixed.has(id)) refuse(id, 'this section has no bullet marks, so its lines stay together. Leave out the whole section or none of it');
  }
  const top = []; const hasSummary = o.sections.some((s) => s.kind === 'summary');
  for (const [i, s] of (summary || []).entries()) {
    const at = `summary ${i + 1}`;
    if (hasSummary) { refuse(at, 'the resume already has a summary, so reword that one by its ids'); break; }
    if (i > 2) { refuse(at, 'three sentences at most'); break; }
    if (mode !== 'full') { refuse(at, 'the user does not allow new wording'); break; }
    const was = lines.get(s.from); const why = was === undefined ? ['there is no line with this id'] : checkLine(s.text, was);
    if (why.length) refuse(at, why.join('; ')); else top.push({ id: at, text: s.text.trim(), from: s.from });
  }

  const out = new Set(leave_out.filter((id) => exists(id) && !fixed.has(id))); const up = first.filter((id) => exists(id) && !fixed.has(id));
  const rank = (id) => { const i = up.indexOf(id); return i < 0 ? up.length : i; };
  const sort = (list, id) => list.map((x, i) => [x, i]).sort(([a, i], [b, j]) => rank(id(a)) - rank(id(b)) || i - j).map(([x]) => x);
  const edit = (ls) => sort(ls.filter((l) => !out.has(l.id)), (l) => l.id).map((l) => ({ ...l, text: now.get(l.id) ?? l.text }));
  const doc = {
    summary: top, educationFirst: o.educationFirst,
    jobs: o.jobs.map((j) => ({ ...j, lines: edit(j.lines) })), schools: o.schools.map((s) => ({ ...s, lines: edit(s.lines) })),
    sections: sort(o.sections.filter((s) => !out.has(s.id)), (s) => s.id).map((s) => ({ ...s, entries: sort(s.entries.filter((e) => !out.has(e.title?.id)), (e) => e.title?.id).map((e) => ({ ...e, lines: edit(e.lines) })).filter((e) => e.title || e.lines.length) })).filter((s) => s.entries.length),
  };
  const still = new Set([...linesOf(doc).map((l) => l.id), ...doc.sections.flatMap((s) => s.entries.map((e) => e.title?.id))]);
  return {
    doc, fix, kept,
    changes: [...now].filter(([id]) => still.has(id)).map(([id, text]) => ({ id, was: lines.get(id), now: text })).concat(top.map((s) => ({ id: s.id, was: lines.get(s.from), now: s.text, added_on_top: true }))),
    left_out: [...lines, ...[...titles].map(([id, e]) => [id, e.title.text])].filter(([id]) => !still.has(id)).map(([, t]) => t),
    moved_up: up.filter((id) => still.has(id) || doc.sections.some((s) => s.id === id)).length,
  };
}

// What the AI reads before it decides.
export const forAi = (o) => ({
  work: o.jobs.map((j) => ({ job: `${j.title}, ${j.company}`, lines: Object.fromEntries(j.lines.map((l) => [l.id, l.text])) })),
  education: o.schools.filter((s) => s.lines.length).map((s) => ({ school: s.school, lines: Object.fromEntries(s.lines.map((l) => [l.id, l.text])) })),
  other_sections: o.sections.map((s) => ({ id: s.id, heading: s.title, ...(s.fixed ? { keep_together: true } : {}), entries: s.entries.map((e) => ({ ...(e.title ? { id: e.title.id, title: e.title.text } : {}), lines: Object.fromEntries(e.lines.map((l) => [l.id, l.text])) })) })),
});
