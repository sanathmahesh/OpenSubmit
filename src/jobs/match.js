// Decides if a job fits what the person asked for, and how well. Plain code, so the same job always gets the same score.
const PLAIN = [
  [/\b(developer|programmer|engineering|engineers|developers)\b/g, 'engineer'], [/\bsr\b/g, 'senior'], [/\bjr\b/g, 'junior'], [/\bswe\b/g, 'software engineer'],
  [/\bml\b/g, 'machine learning'], [/\bfront end\b/g, 'frontend'], [/\bback end\b/g, 'backend'], [/\bfull stack\b/g, 'fullstack'], [/\bmanagers\b/g, 'manager'], [/\bmgr\b/g, 'manager'],
  [/\bqa\b/g, 'quality assurance'], [/\bux\b/g, 'user experience'], [/\bui\b/g, 'user interface'], [/\binternship\b/g, 'intern'], [/\banalysts\b/g, 'analyst'],
];
const folded = new Map(); // titles, places and names come back thousands of times while a search runs
export const fold = (raw) => {
  const s = String(raw ?? ''); const old = folded.get(s); if (old !== undefined) return old;
  const out = (/^[\x00-\x7f]*$/.test(s) ? s : s.normalize('NFKD').replace(/\p{M}/gu, '')).toLowerCase().replace(/&/g, ' and ').replace(/[^\p{L}\p{N}+#]+/gu, ' ').trim();
  if (s.length < 200) { if (folded.size > 50000) folded.clear(); folded.set(s, out); }
  return out;
};
const title = (s) => PLAIN.reduce((t, [re, to]) => t.replace(re, to), fold(s)).replace(/\b(\p{L}{3,}[^s\W])s\b/gu, '$1'); // nurses, teachers
const known = new Map(); // the wanted titles are compared with millions of others
const wantedTitle = (x) => { if (!known.has(x)) known.set(x, title(x)); return known.get(x); };
const has = (text, phrase) => ` ${text} `.includes(` ${phrase} `);
export const company = (s) => fold(s).replace(/\b(inc|incorporated|llc|ltd|limited|corp|corporation|gmbh|plc|the)\b/g, '').replace(/\s+/g, ' ').trim();
export const sameTitle = (a, b) => title(a) === title(b);

// "Software Engineering Manager" has every word of "Software Engineer" but is another job.
const OTHER_JOB = ['manager', 'director', 'head', 'vp', 'president', 'recruiter', 'teacher', 'instructor'];
export function titleFit(jobTitle, wanted) {
  const t = title(jobTitle); const w = new Set(t.split(' '));
  let best = 0;
  for (const x of wanted) {
    const want = wantedTitle(x); const words = want.split(' ').filter((y) => !['of', 'and', 'the', 'a'].includes(y));
    if (!words.length || !words.every((y) => w.has(y))) continue;
    if (OTHER_JOB.some((y) => w.has(y) && !words.includes(y))) continue;
    best = Math.max(best, has(t, want) ? 1 : 0.75);
  }
  return best;
}
// "Staff Nurse" and "Staff Accountant" are not senior the way "Staff Engineer" is, and a word of the wanted title says nothing about level.
export function levelOf(jobTitle, wanted = []) {
  let t = title(jobTitle);
  for (const x of wanted) { const w = wantedTitle(x); if (w && has(t, w)) t = ` ${t} `.replace(` ${w} `, ' ').trim(); }
  if (/\b(intern|co op|coop|apprentice|working student|werkstudent)\b/.test(t)) return 'intern';
  if (/\b(vp|vice president|chief|director|head of)\b/.test(t)) return 'executive';
  if (/\b(principal|lead|distinguished|architect)\b/.test(t) || (/\bstaff\b/.test(t) && /\b(engineer|scientist|designer|researcher|product manager)\b/.test(title(jobTitle)))) return 'lead';
  if (/\b(senior|iii|iv)\b/.test(t)) return 'senior';
  if (/\b(junior|entry level|entry|new grad|graduate|early career|associate)\b/.test(t)) return 'entry';
  return null;
}

const US = Object.fromEntries('AL Alabama|AK Alaska|AZ Arizona|AR Arkansas|CA California|CO Colorado|CT Connecticut|DE Delaware|FL Florida|GA Georgia|HI Hawaii|ID Idaho|IL Illinois|IN Indiana|IA Iowa|KS Kansas|KY Kentucky|LA Louisiana|ME Maine|MD Maryland|MA Massachusetts|MI Michigan|MN Minnesota|MS Mississippi|MO Missouri|MT Montana|NE Nebraska|NV Nevada|NH New Hampshire|NJ New Jersey|NM New Mexico|NY New York|NC North Carolina|ND North Dakota|OH Ohio|OK Oklahoma|OR Oregon|PA Pennsylvania|RI Rhode Island|SC South Carolina|SD South Dakota|TN Tennessee|TX Texas|UT Utah|VT Vermont|VA Virginia|WA Washington|WV West Virginia|WI Wisconsin|WY Wyoming|DC District of Columbia'
  .split('|').map((x) => [x.slice(0, 2), fold(x.slice(3))]));
const COUNTRIES = (() => {
  const names = new Intl.DisplayNames(['en'], { type: 'region' }); const out = new Map();
  for (let a = 65; a <= 90; a++) for (let b = 65; b <= 90; b++) {
    const code = String.fromCharCode(a, b); let n; try { n = names.of(code); } catch { continue; }
    if (n && n !== code && !/unknown|outlying|pseudo/i.test(n)) out.set(fold(n), code);
  }
  for (const [n, c] of [['usa', 'US'], ['u s', 'US'], ['united states of america', 'US'], ['uk', 'GB'], ['england', 'GB'], ['scotland', 'GB'], ['uae', 'AE'], ['korea', 'KR'], ['turkey', 'TR'], ['czech republic', 'CZ'], ['deutschland', 'DE']]) out.set(n, c);
  out.delete('georgia'); out.delete('jersey'); // also US states
  return out;
})();
// Big cities that job pages often write with no country after them.
const CITIES = { US: 'new york city|nyc|new york|san francisco|sf|bay area|los angeles|seattle|chicago|boston|austin|denver|atlanta|mountain view|palo alto|sunnyvale|san jose|menlo park|washington dc', GB: 'london|manchester|edinburgh', DE: 'berlin|munich|hamburg|frankfurt|cologne', FR: 'paris', NL: 'amsterdam', IE: 'dublin', ES: 'madrid|barcelona', PL: 'warsaw|krakow|wroclaw', PT: 'lisbon|porto', IN: 'bangalore|bengaluru|hyderabad|mumbai|pune|chennai|gurgaon|gurugram|noida|new delhi|delhi', CA: 'toronto|vancouver|montreal|ottawa|calgary|waterloo', AU: 'sydney|melbourne|brisbane', JP: 'tokyo|osaka', CN: 'beijing|shanghai|shenzhen', KR: 'seoul', BR: 'sao paulo', MX: 'mexico city|guadalajara', IL: 'tel aviv', CH: 'zurich|geneva', SE: 'stockholm', DK: 'copenhagen', AT: 'vienna', IT: 'milan|rome', SG: 'singapore', PH: 'manila', AR: 'buenos aires', CO: 'bogota' };
const REGIONS = /\b(emea|apac|latam|europe|european union|eu|asia|africa|middle east|latin america|south america|nordics|dach|benelux)\b/;
const NICK = [['nyc', 'new york'], ['new york city', 'new york'], ['sf', 'san francisco'], ['la', 'los angeles'], ['bengaluru', 'bangalore']];
export const code = (s) => COUNTRIES.get(fold(s)) || (/^[A-Z]{2}$/.test(s) ? s : null);

const places = new Map();
const countriesIn = (raw) => { let c = places.get(raw); if (!c) { if (places.size > 20000) places.clear(); places.set(raw, c = lookUp(raw)); } return c; };
function lookUp(raw) {
  const t = fold(raw); const out = new Set();
  for (const [n, c] of COUNTRIES) if (has(t, n)) out.add(c);
  for (const [c, list] of Object.entries(CITIES)) if (list.split('|').some((x) => has(t, x))) out.add(c);
  if (/(^|[^A-Za-z])(US|USA|U\.S\.A?\.?)(?![A-Za-z])/.test(raw)) out.add('US');
  const far = /\bremote\W+([A-Z]{2})(?![A-Za-z])/i.exec(raw)?.[1]; if (far && far === far.toUpperCase() && [...COUNTRIES.values()].includes(far)) out.add(far); // "Remote - MX"
  // DE, IN, CA and others are also country codes: "Berlin, DE" is not Delaware.
  const abroad = new Set(out);
  for (const [ab, name] of Object.entries(US)) if ((!abroad.has(ab) && new RegExp(`(,|-|\\||;|^|\\()\\s*${ab}(?=\\s*($|[,;|)\\d-]))`).test(raw)) || (has(t, name) && !(name === 'new mexico'))) out.add('US');
  if (has(t, 'new mexico') && !/(^|[^w])\s*mexico/.test(t.replace('new mexico', ''))) { out.add('US'); out.delete('MX'); }
  return out;
}
export const isRemote = (job) => job.workplace === 'remote' || (job.workplace !== 'hybrid' && job.workplace !== 'onsite' && /\b(remote|work from home|anywhere|worldwide|distributed)\b/i.test(`${job.location} ${job.title}`) && !/\bnot remote|hybrid\b/i.test(job.location || ''));

// yes, no, or unsure when the job does not say enough. Unsure jobs are kept and marked, never dropped in silence.
export function placeFit(job, s) {
  const raw = [job.location, job.country && (code(job.country) ? new Intl.DisplayNames(['en'], { type: 'region' }).of(code(job.country)) : job.country)].filter(Boolean).join('; ');
  const remote = isRemote(job); const text = fold(raw);
  if (s.remote === 'only' && !remote) return job.workplace || text ? 'no' : 'unsure';
  if (remote && s.remote !== 'no') {
    const mine = new Set(s.countries.map(code).filter(Boolean));
    const theirs = countriesIn(raw);
    if (!mine.size || [...theirs].some((c) => mine.has(c)) || /\b(anywhere|worldwide|global)\b/.test(text)) return 'yes';
    if (theirs.size || REGIONS.test(text)) return s.places.length && inPlace(raw, s.places) ? 'yes' : 'no';
    return 'unsure';
  }
  if (remote && s.remote === 'no' && !s.places.length) return 'no';
  if (!s.places.length) {
    const mine = new Set(s.countries.map(code).filter(Boolean)); const theirs = countriesIn(raw);
    if (!mine.size) return 'yes';
    return [...theirs].some((c) => mine.has(c)) ? 'yes' : theirs.size && !/^(na|n a)$/.test(text) ? 'no' : 'unsure';
  }
  if (inPlace(raw, s.places)) return 'yes';
  if (job.local && !countriesIn(raw).size) return 'unsure'; // an employer found for this person often writes only the name of a school or a ward
  return !text || /^(\d+ locations?|multiple locations?|various|flexible|hybrid|on ?site|n a|na|tbd)$/.test(text) || s.countries.some((c) => COUNTRIES.get(text) === code(c)) ? 'unsure' : 'no';
}
function inPlace(raw, places) {
  let t = fold(raw); for (const [a, b] of NICK) t = ` ${t} `.replaceAll(` ${a} `, ` ${b} `).trim();
  const theirs = countriesIn(raw);
  return places.some((p) => {
    const c = COUNTRIES.get(fold(p)); if (c) return theirs.has(c);
    const st = Object.entries(US).find(([ab, n]) => n === fold(p) || ab === p.trim());
    if (st && !/^new york$/i.test(p.trim())) return has(t, st[1]) || new RegExp(`(,|-|\\||;|^|\\()\\s*${st[0]}(?=\\s*($|[,;|)\\d-]))`).test(raw);
    let city = fold(p.split(',')[0]); for (const [a, b] of NICK) if (city === a) city = b;
    if (!has(t, city)) return false;
    // "Cambridge, MA" is not Cambridge in England.
    const rest = p.split(',').slice(1).join(',').trim(); if (!rest) return true;
    const want = countriesIn(`x, ${rest}`); return !theirs.size || !want.size || [...want].some((x) => theirs.has(x));
  });
}

export function yearsAsked(text) {
  let most = 0;
  for (const m of String(text || '').matchAll(/(\d{1,2})\s*(?:\+|\s*(?:-|–|—|to)\s*\d{1,2}\+?)?\s*(?:years?|yrs?)\b(?=[^.\n;]{0,60}\bexperience\b)/gi)) { const n = Number(m[1]); if (n <= 20) most = Math.max(most, n); }
  return most || null;
}
// Months worked, with jobs that overlap counted once.
export function yearsWorked(profile, now = new Date()) {
  const num = (s) => { const m = /^(\d\d)\/(\d{4})$/.exec(s || ''); return m ? Number(m[2]) * 12 + Number(m[1]) - 1 : null; };
  const months = new Set();
  for (const w of profile?.work || []) {
    const a = num(w.from); const b = w.current ? now.getFullYear() * 12 + now.getMonth() : num(w.to);
    if (a != null && b != null) for (let i = a; i <= b && i - a < 720; i++) months.add(i);
  }
  return months.size ? Math.round(months.size / 1.2) / 10 : null;
}

// Stretching reaches one level up, and with "far" one down too. Internships are only for people who ask for them.
const LADDER = ['entry', 'senior', 'lead', 'executive'];
const reach = (s) => (!s.stretch || s.stretch === 'none' ? s.levels : [...s.levels, ...s.levels.flatMap((l) => { const i = LADDER.indexOf(l); return i < 0 ? ['entry'] : [LADDER[i + 1], ...(s.stretch === 'far' && i ? [LADDER[i - 1]] : [])]; })]);

// Why a job is out, or null if it stays.
export function ruleOut(job, s, now = Date.now()) {
  if (!job.picked && !titleFit(job.title, s.titles)) return 'title';
  const t = title(job.title);
  if (s.not_titles.some((x) => has(t, title(x)))) return 'a word in the title you skip';
  const level = job.level || levelOf(job.title, s.titles); if (s.levels.length && level && !reach(s).includes(level)) return `level (${level})`;
  if (s.not_companies.some((x) => company(x) === company(job.company))) return 'a company you skip';
  if (placeFit(job, s) === 'no') return 'place';
  if (s.posted_within_days && job.posted && now - job.posted > s.posted_within_days * 864e5) return 'too old';
  const top = job.salary && (job.salary.max ?? job.salary.min);
  if (s.min_salary && top && (job.salary.currency || '').toUpperCase() === s.currency.toUpperCase() && top < s.min_salary) return 'pay';
  if (!s.skip_if_says.length) return null;
  const all = fold(`${job.title} ${job.description || ''}`); const said = s.skip_if_says.find((x) => fold(x) && has(all, fold(x)));
  if (said) return `it says "${said}"`;
  return null;
}

export function score(job, s, years = null, now = Date.now()) {
  const why = []; let got = 0; let out = 0; let minus = 0;
  const part = (weight, share, note) => { got += weight * share; out += weight; if (note) why.push(note); };
  const tf = titleFit(job.title, s.titles); part(45, tf || 0.75, tf === 1 ? 'title matches' : tf ? 'title has all the words' : 'your AI picked it');
  if (s.skills.length) {
    if (job.description) {
      const d = fold(job.description); const hit = s.skills.filter((x) => fold(x) && has(d, fold(x)));
      part(35, Math.min(1, hit.length / Math.min(6, s.skills.length)), hit.length ? `asks for ${hit.slice(0, 8).join(', ')}` : 'names none of your skills');
    } else part(35, 0.5, 'description not read yet');
  }
  const pf = placeFit(job, s); part(10, pf === 'yes' ? 1 : 0.4, pf === 'yes' ? null : 'place not clear');
  const days = job.posted ? Math.max(0, (now - job.posted) / 864e5) : null;
  part(10, days == null ? 0.5 : days <= 3 ? 1 : days <= 7 ? 0.8 : days <= 14 ? 0.6 : days <= 30 ? 0.4 : 0.2, days == null ? null : `posted ${Math.floor(days)} days ago`);
  const have = s.years ?? years; const asks = yearsAsked(job.description);
  if (asks != null) {
    why.push(`asks for ${asks}+ years`);
    if (have != null && asks > have) { minus = Math.min(35, Math.ceil(asks - have) * 8); why.push(`you have about ${have}`); }
  }
  return { score: Math.max(0, Math.round((got / out) * 100 - minus)), why };
}
