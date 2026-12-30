// A cover letter built from checked sentences. A sentence about the person needs the resume line it comes from.
// Anything else can only say why they want this job, in words from the job post.
import { checkHope, checkLine } from './claims.js';

const flat = (s) => String(s ?? '').normalize('NFKC').toLowerCase().replace(/\s+/g, ' ');
export function buildLetter({ paragraphs = [], company = '' }, { outline: o, lines, posting, job, profile }) {
  const fix = []; const sources = [];
  const firm = company.trim();
  if (!firm) fix.push({ at: 'company', why: 'say which company this is, as the job post writes it' });
  else if (firm.length > 80 || !flat(`${posting.company} ${posting.text}`).includes(flat(firm))) fix.push({ at: 'company', why: `the job post does not say "${firm.slice(0, 80)}"` });
  if (!posting.text) fix.push({ at: 'job post', why: 'the job description was not saved, so there is nothing to check the letter against. Call open_job with the job link again' });
  const body = paragraphs.map((p, i) => p.map((s, j) => {
    const at = `paragraph ${i + 1}, sentence ${j + 1}`; const text = String(s.text ?? '').trim();
    let why;
    if (!text) why = ['it is empty'];
    else if (s.from) {
      const was = lines.get(s.from); const w = o.jobs.find((x) => s.from.startsWith(`${x.id}.`));
      if (was === undefined) why = ['there is no resume line with this id'];
      else {
        // "At Acme, as an Engineer, I ..." is true of any line from that job.
        const said = text.replace(/^(at|while at|with) (?=\p{Lu})/iu, 'at ');
        why = checkLine(said, was, { extra: `I my at ${w ? `${w.company} ${w.title}` : ''}`, letter: true });
      }
      sources.push({ now: text, was });
    } else why = checkHope(text, `${posting.text} ${firm} ${job}`);
    if (why.length) fix.push({ at, text, why: why.join('; ') });
    return text;
  }).join(' ')).filter(Boolean);
  if (!body.length) fix.push({ at: 'paragraphs', why: 'the letter is empty' });
  if (paragraphs.length > 5 || body.join(' ').split(/\s+/).length > 350) fix.push({ at: 'length', why: 'keep it under 350 words and five paragraphs' });
  const name = [profile.first_name, profile.last_name].filter(Boolean).join(' ');
  return { fix, sources, text: ['Dear hiring team,', `I am applying for the ${job} role at ${firm}.`, ...body, `Sincerely,\n${name}`].join('\n\n') };
}
