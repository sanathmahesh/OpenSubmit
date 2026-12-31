// The sensitive answers the person gives once, during setup, so a run doesn't stop for them every time.
// Only code reads this file. It hands back a saved answer when the question clearly asks the same thing,
// and nothing at all when there is any doubt. Then the run stops and the person answers.
import fs from 'node:fs';
import path from 'node:path';
import { home } from './store.js';
import { norm, isPersonal } from './rules.js';

const SKIP = "I don't want to answer";
export const QUESTIONS = [
  { key: 'country', ask: 'Which country are you applying for jobs in? The next answers are only used for that country.' },
  { key: 'work_authorization', ask: 'Are you legally authorized to work in that country?', options: ['Yes', 'No'] },
  { key: 'sponsorship', ask: 'Will you now or in the future need a company to sponsor a visa for you there?', options: ['Yes', 'No'] },
  { key: 'relocation', ask: 'Are you willing to move anywhere in that country for a job? Skip this if it depends on the job.', options: ['Yes', 'No'] },
  { key: 'salary', ask: 'What yearly salary do you want? Write it the way it should appear on forms, for example 120000.' },
  { key: 'background_check', ask: 'Are you willing to have a background check?', options: ['Yes', 'No'] },
  { key: 'over_18', ask: 'Are you 18 or older?', options: ['Yes', 'No'] },
  { key: 'terms', ask: 'May OpenSubmit tick these boxes on job applications for you, without asking each time?\n  - "I agree to the terms and conditions" of the application or the job site\n  - "I have read the privacy notice", and using your details for the application, also by companies that help with hiring\n  - "My answers are true and complete"\nThe text of each one is saved in the log. It still stops for anything else, such as arbitration, a non-compete, a background check, marketing or a signature.', options: ['Yes', 'No'] },
  { key: 'gender', ask: 'What is your gender?', options: ['Man', 'Woman', 'Non-binary', SKIP] },
  { key: 'race', ask: 'What is your race?', options: ['American Indian or Alaska Native', 'Asian', 'Black or African American', 'Native Hawaiian or Other Pacific Islander', 'White', 'Two or more races', SKIP] },
  { key: 'hispanic', ask: 'Are you Hispanic or Latino?', options: ['Yes', 'No', SKIP] },
  { key: 'disability', ask: 'Do you have a disability, or have you had one in the past?', options: ['Yes', 'No', SKIP] },
  { key: 'veteran', ask: 'Are you a veteran of the US military? "Protected" covers disabled, recently separated, wartime or campaign badge, and Armed Forces service medal veterans.',
    options: ['I am not a veteran', 'I am a veteran, but not a protected veteran', 'I am a protected veteran', SKIP] },
];

const file = () => path.join(home(), 'standing.json');
// Keeps only known questions with a valid answer.
const tidy = (a) => Object.fromEntries(QUESTIONS.map((q) => [q.key, a?.[q.key]])
  .filter(([key, v]) => typeof v === 'string' && v.trim() && (!QUESTIONS.find((q) => q.key === key).options || QUESTIONS.find((q) => q.key === key).options.includes(v))));
export const loadStanding = () => {
  try { return tidy(JSON.parse(fs.readFileSync(file(), 'utf8'))); } catch (e) { if (e.code === 'ENOENT') return {}; throw new Error(`Could not read ${file()}: ${e.message}`); }
};
export const saveStanding = (answers) => {
  fs.mkdirSync(home(), { recursive: true, mode: 0o700 });
  const tmp = `${file()}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(tidy(answers), null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file()); // never half written, and private even if an older file was not
};

// Which country a question is about. "us" alone is a word, "US" is a country.
const names = new Intl.DisplayNames(['en'], { type: 'region' });
const COUNTRIES = [];
for (let a = 65; a < 91; a++) for (let b = 65; b < 91; b++) { const c = String.fromCharCode(a, b); const n = names.of(c); if (n !== c && !['EU', 'EZ', 'UN', 'ZZ', 'XA', 'XB'].includes(c)) COUNTRIES.push([norm(n), c]); }
COUNTRIES.push(['united states of america', 'US'], ['usa', 'US'], ['great britain', 'GB'], ['england', 'GB'], ['scotland', 'GB'], ['wales', 'GB'], ['northern ireland', 'GB'], ['holland', 'NL'], ['uae', 'AE'], ['turkey', 'TR'],
  ['europe', 'EU'], ['european union', 'EU'], ['eu', 'EU'], ['eea', 'EU'], ['schengen', 'EU']);
const countriesIn = (text) => {
  let t = ` ${norm(String(text).replace(/\bU\.? ?S\.?(?: ?A\.?)?(?![\w])/g, ' usa ').replace(/\bU\.? ?K\.?(?![\w])/g, ' great britain '))} `.replace(/[.](?= )/g, '');
  const found = new Set();
  for (const [n, c] of [...COUNTRIES].sort((x, y) => y[0].length - x[0].length)) if (t.includes(` ${n} `)) { found.add(c); t = t.replaceAll(` ${n} `, ' , '); }
  return found;
};

// Saved answers about these only count for one known country.
export const NEEDS_COUNTRY = ['work_authorization', 'sponsorship', 'relocation', 'salary'];
export const oneCountry = (text) => countriesIn(text || '').size === 1;

// Every saved answer covers one exact question. The patterns take the whole sentence, so an added condition means no match.
const WHERE = String.raw`( in (the )?(PLACE|(this|the|that) (country|location)( (where|in which|to which|for which|you|of|this|the|job|position|role|is|are|will be|located|based|applying|apply|have applied|for|to|in))*))?`;
const same = (source) => new RegExp(`^${source.replace('WHERE', WHERE)}$`);
const AUTH = [
  same(String.raw`(are|can) you (currently |presently )?((legally |lawfully )(authorized|eligible|permitted|entitled|allowed|able)|authorized|eligible|permitted|entitled)( to work| to be employed| for employment)( legally| lawfully)?WHERE`),
  same(String.raw`do you (currently )?have (the )?(legal |lawful )?(right|authorization) to workWHERE`), same(String.raw`can you (legally|lawfully) workWHERE`),
];
const VISA = String.raw`( (an? )?(employment |work |immigration |employer )?(visa|authorization|permit)?( status)?( (e.?g|i.?e) .{0,40})?)?`;
const SPONSOR = [
  same(String.raw`(will|do|would) you (now or in the future |now or at any time in the future |now or will you in the future |currently or in the future |currently |presently |now |in the future |ever )?(require|need)( now or in the future)? (us to provide |our |the company s |company |employer )?((an? )?(employment |work |immigration |employer )?(visa )?)?sponsorship( from (us|the company|an employer|our company))?( for| to obtain| to maintain)?${VISA}( to work)?WHERE( now or in the future)?`),
  /^(visa |employment |immigration )?sponsorship (required|needed)$/,
];
const RELOCATE = [same(String.raw`(are|would) you (be )?(willing|open|able|prepared) to relocat(e|ing|ion)( for (this|the) (job|role|position|opportunity))?( if (needed|required|necessary))?WHERE`), /^willing to relocate$/];
const CHECK = [/^(are|would) you (be )?(willing|prepared|able) to (undergo|have|complete|submit to|submit|take|pass through|go through) (a |an )?(pre employment |standard |routine )?background (check|screening|investigation)( (if|as) .{0,40}| during the (hiring|application|recruitment|recruiting) process| prior to .{0,30}| before .{0,30})?$/];
const ADULT = [/^are you (at least |over (the age of )?|above (the age of )?)?18( years)?( of age| old)?( or (older|over|above))?$/];
const LEGAL_AGE = [same(String.raw`are you (of|over|at least) (the )?(legal|minimum legal|legal working|legal minimum) age( to work)?WHERE`)];
const SALARY = /^((what (is|are) )?(your )?((desired|expected|target) (annual |yearly |base |annual base )?salary|(annual |yearly )?salary (expectations?|requirements?))( for this (role|position|job))?|salary (desired|expected))( \$?usd| \$| per year| annually| yearly)*$/;

const flat = (s) => norm(String(s ?? '').normalize('NFKC').replace(/authoris/gi, 'authoriz').replace(/[$]/g, ' $ ')).replace(/[.](?=\s|$)/g, '').replace(/^(please (answer|indicate|select|confirm) )/, '').replace(/\s+/g, ' ').trim();
const oneOf = (options, fits) => { const m = options.filter(fits); return m.length === 1 ? m[0] : undefined; };
// Turns yes or no into the choice on this site. Without a list of choices it is just "Yes" or "No".
const yesNo = (answer, f) => {
  if (answer !== 'Yes' && answer !== 'No') return undefined;
  if (!f.options?.length) return ['text', 'long_text', 'dropdown', 'search', 'list'].includes(f.type) ? answer : undefined;
  if (f.options.some((o) => !/^(yes|no|select( one)?|choose( one)?)$/.test(flat(o)))) return undefined; // "Yes, with conditions" is for the person
  return oneOf(f.options, (o) => flat(o) === answer.toLowerCase());
};
const DECLINE = /^((i|we) )?(prefer|choose|wish|would prefer|would rather|d prefer|d rather|do|don t|decline|want)( not)?( (want|wish|care|choose))?( to)? (answer|say|disclose|self identify|identify|specify|state|respond|provide|self disclose|share)( .{0,40})?$/;
const declines = (o) => { const t = bare(o); return /^(not declared|not disclosed|declined to (state|answer|say|disclose|self identify|identify))$/.test(t) || (DECLINE.test(t) && /\bnot\b|don t|decline/.test(t)); };

const HOME_NOTE = / ?\((united states( of america)?|usa|us|u\.s\.a?\.?)\)$/i;
const bare = (o) => flat(String(o).replace(HOME_NOTE, ''));
const personal = {
  gender: {
    label: /^(what is your |your |please select your |select your )?(gender|gender identity)$/, // sex can have another answer
    choices: (o) => /^(male|female|man|woman)$/.test(o),
    pick: (a, options) => oneOf(options, (o) => ({ Man: /^(man|male)$/, Woman: /^(woman|female)$/, 'Non-binary': /^non ?binary$/ })[a].test(bare(o))),
  },
  hispanic: {
    label: /^((are you|do you (identify|consider yourself)( as)?) )?(of )?hispanic( or | )?(latin[oa])?(( or | )latin[oa])?( ethnicity| origin)?$|^ethnicity$/,
    choices: (o) => /^(not )?hispanic or latino$/.test(o),
    pick: (a, options) => oneOf(options, (o) => (a === 'Yes' ? /^(yes|hispanic or latin[oa]|yes i am hispanic or latin[oa])$/ : /^(no|not hispanic or latin[oa]|no i am not hispanic or latin[oa])$/).test(bare(o))),
  },
  race: {
    label: /^(what is your |your |please select your |select your )?(race|race ethnicity|race and ethnicity|race or ethnicity|ethnicity race|ethnicity)( select one| check one)?$/,
    choices: (o) => /^(black or african american|white|asian)\b/.test(o),
    pick: (a, options, saved) => {
      const latino = oneOf(options, (o) => /^hispanic or latin[oa]$/.test(bare(o)));
      // These forms ask both questions in one, so both answers have to be known.
      if (options.some((o) => /hispanic|latin/i.test(o)) && saved.hispanic !== 'No') return saved.hispanic === 'Yes' ? latino : undefined;
      const words = (o) => bare(o).replace(/ not hispanic or latin[oa]$/, '').replace('hawaiian or pacific', 'hawaiian or other pacific').replace('alaskan', 'alaska');
      return oneOf(options, (o) => words(o) === flat(a) || (a === 'Two or more races' && words(o) === 'two or more'));
    },
  },
  disability: {
    label: /^((what is your )?disability( status)?|do you have a disability( or have you (ever )?had one in the past)?|(please )?(check|select) one of the (boxes|options) below|self identification of disability|voluntary self identification of disability)$/,
    choices: (o) => /disabilit/.test(o),
    pick: (a, options) => oneOf(options, (o) => { const t = bare(o); return (a === 'Yes' ? /^yes( i have| i ve)?( a)? disabilit|^yes$|^yes i have (or previously had )?a disability|^i have a disability/ : /^no$|^no i (do not|don t) have a disability|^i (do not|don t) have a disability/).test(t); }),
  },
  veteran: {
    label: /^((what is your |your |protected )?veteran( status)?|are you a (protected )?veteran|protected veteran status|military status)$/,
    choices: (o) => /veteran/.test(o),
    pick: (a, options, _, label) => {
      const isProtected = a === 'I am a protected veteran'; const served = isProtected || a !== 'I am not a veteran';
      const plain = options.filter((o) => /^(yes|no)$/.test(bare(o)));
      if (plain.length) {
        if (options.some((o) => !/^(yes|no)$/.test(bare(o)) && !declines(o)) || !/^are you a |^protected veteran( status)?$/.test(label)) return undefined;
        return oneOf(plain, (o) => bare(o) === ((/protected/.test(label) ? isProtected : served) ? 'yes' : 'no'));
      }
      const fits = (o) => {
        const t = bare(o).replace(/^(yes|no) /, '');
        if (/^i am not a veteran$|^not a veteran$|^i am not a veteran i did not serve/.test(t)) return !served;
        if (/^i am a veteran but (i am )?not a protected veteran$|^(i am a )?veteran but not( a)? protected( veteran)?$/.test(t)) return served && !isProtected;
        if (/^(i am )?not a protected veteran$/.test(t)) return !isProtected;
        if (/^i am a protected veteran$|^protected veteran$|^i identify as (a protected veteran|one or more of the classifications of (a )?protected veterans?.*)$/.test(t)) return isProtected;
        if (/^(i am a )?veteran$/.test(t)) return served;
        return false;
      };
      const all = options.filter(fits);
      return all.length > 1 ? oneOf(all, (o) => /^i am not a veteran|^not a veteran|but/.test(bare(o))) : all[0];
    },
  },
};
const EMPTY = /^((please )?(select|choose|check)( (one|an option|one of the following|one of the (boxes|options) below))?|yes no|i am|which best describes you|status)$/;
const OTHERS = /referenc|emergency|spouse|partner|dependent|relative|beneficiar|manager|supervisor/i;

// The person's saved answer, written the way this question wants it, or undefined.
// With "options" it is always one of them, letter for letter. A dropdown that hasn't been opened has none:
// call again with the options once it is open, because "Man" may be "Male" there.
export function standingAnswer(field, saved = loadStanding()) {
  const f = typeof field === 'string' ? { label: field, type: 'text' } : field || {};
  if (f.type === 'checkbox' || f.type === 'file' || f.type === 'date' || !f.label || f.label.length > 400) return undefined;
  if (OTHERS.test(`${f.section || ''} ${f.step || ''}`)) return undefined;
  const label = flat(f.label); const options = f.options || [];
  if (!label) return undefined;

  const about = countriesIn(`${f.label} ${f.section || ''}`); const mine = [...countriesIn(saved.country || '')];
  const here = mine.length === 1 && [...about].every((c) => c === mine[0]);
  // The country's own name becomes PLACE, so "in the evenings" is never taken for a country.
  let placed = ` ${flat(String(f.label).replace(/\bU\.? ?S\.?(?: ?A\.?)?(?![\w])/g, 'USA').replace(/\bU\.? ?K\.?(?![\w])/g, 'Great Britain'))} `;
  for (const [n, c] of [...COUNTRIES].sort((x, y) => y[0].length - x[0].length)) if (c === mine[0]) placed = placed.replaceAll(` ${n} `, ' PLACE ');
  placed = placed.replace('PLACE PLACE', 'PLACE').trim();
  const asks = (list) => list.some((re) => re.test(placed));

  if (here && asks(AUTH)) return yesNo(saved.work_authorization, f);
  if (here && asks(SPONSOR)) {
    // "Yes, now or later" doesn't say whether it is needed today. "No" covers both.
    if (saved.sponsorship === 'Yes' && /\b(currently|presently|now|in the future)\b/.test(placed) && !/(now|currently) or\b/.test(placed)) return undefined;
    return yesNo(saved.sponsorship, f);
  }
  if (here && asks(RELOCATE)) return yesNo(saved.relocation, f);
  if (asks(CHECK)) return yesNo(saved.background_check, f);
  if (asks(ADULT)) return yesNo(saved.over_18, f);
  // 18 is old enough to work anywhere. Under 18 may be too, so that one is for the person.
  if (asks(LEGAL_AGE)) return saved.over_18 === 'Yes' ? yesNo('Yes', f) : undefined;
  if (SALARY.test(label)) return here && /^(text|long_text)$/.test(f.type) && (!/[$]|usd/.test(label) || mine[0] === 'US') ? saved.salary : undefined;

  for (const [key, p] of Object.entries(personal)) {
    const byLabel = p.label.test(label) && !EMPTY.test(label);
    const byChoices = EMPTY.test(label) && options.some((o) => p.choices(bare(o)));
    if (!byLabel && !byChoices) continue;
    if (key === 'hispanic' && /ethnicity$/.test(label) && options.some((o) => personal.race.choices(bare(o)))) continue; // that one is about race
    if (!saved[key]) return undefined;
    if (!options.length) return ['dropdown', 'search', 'list'].includes(f.type) ? saved[key] : undefined;
    return saved[key] === SKIP ? oneOf(options, declines) : p.pick(saved[key], options, saved, label);
  }
  return undefined;
}

// Consent boxes. The person gave one standing OK for the three ordinary kinds: application terms, privacy notices, and "my answers are true".
// Never ticked when any of this appears anywhere in the text.
const UNUSUAL = /arbitrat|compet(e|ition)\b|solicit|class.action|\bjury|\bwaiv|\breleas(e|es|ing) |indemnif|liabilit|marketing|advertis|promotion|newsletter|subscri|talent (pool|communit|network|pipeline|database|bank)|(future|other|new) (jobs?|roles?|positions?|openings?|vacanc|opportunit)|\bsms\b|text.messag|texts\b|whatsapp|\bcalls?\b|phone|credit|consumer report|investigative|\bdrug|medical|criminal|\breferences?\b|(former|previous|current|past) employer|signature|\bsign(s|ed|ing)?\b|initials|\brecord(ed|ing|s)|video|biometric|non.?disclosure|confidential|\bassign|\bfees?\b|\bpay|salary|relocat|sponsor|\bvisa|legally|sensitive|special categor|\bon file\b|\bat.will\b|\bopt\b|unless|except|\b(i|you) (do|will|can|could|would|may|am|are)(n't| not)\b/i;
// The words of a short, ordinary box.
const ORDINARY = new Set(`a an the this that these those all any each and or of to in on for with by from at as is are be been was were will would may can has have had it its i my me we us our you your
  yes check checking tick ticking click clicking select box checkbox button above below following statement statements confirm confirming acknowledge accept agree agreeing certify declare attest affirm hereby consent understand understood read reviewed bound abide comply
  terms term conditions condition use service website site agreement policy policies privacy notice notices statement data protection candidate candidates applicant applicants applicant's recruitment recruiting hiring job jobs career careers employment position role application applications applying apply process processing processed collect collection collected using used purpose purposes personal information details described outlined set out accordance according
  answers answer responses response given provided provide providing submitted submitting submit contained included including attachments resume cv materials documents form true accurate correct complete completed truthful best knowledge belief false misleading incomplete inaccurate untrue omission omissions misrepresentation misrepresentations falsification facts material result lead grounds cause rejection refusal disqualification dismissal termination withdrawal offer consideration considered further if discovered later company employer inc llc ltd corp gmbh`.split(/\s+/));
const SUBJECT = /\bterms\b|privacy|data protection|personal (data|information|details)|\b(true|truthful|accurate|correct)\b/i;

// A sentence made of ordinary words only, apart from one name used like a company's: "Acme's terms", "Acme Privacy Policy", "a job with Acme".
const ordinary = (text) => {
  const unknown = (text.match(/[\p{L}\p{N}][\p{L}\p{N}'&-]*/gu) || []).filter((w) => !ORDINARY.has(w.toLowerCase()) && !ORDINARY.has(w.toLowerCase().replace(/'s$/, '')));
  const company = new Set(unknown.map((w) => w.replace(/'s$/, '')));
  if (company.size > 1 || !unknown.every((w) => /^\p{Lu}/u.test(w))) return false;
  const [name] = company;
  if (!name) return true;
  if (!/^[A-Z][A-Za-z0-9&-]*$/.test(name)) return false;
  const uses = text.split(new RegExp(`(?<![\\p{L}\\p{N}])${name}(?![\\p{L}\\p{N}])`, 'u'));
  return uses.slice(1).every((after, i) => /^'s\b/.test(after) || /^ (candidate|applicant|recruitment|job|privacy|terms|website|site|data protection)\b/i.test(after) || /\b(with|by|at|from|for) $/i.test(uses[i]));
};
const AGREES = /\b(i|we|you|applicants?|candidates?)\b.{0,30}\b(agree|consent|authori[sz]e|accept|acknowledge|certify|confirm|permit|allow|understand|declare|attest|affirm|grant|promise|undertake|commit)\b|\b(agree(ing)?|consent(ing)?|authori[sz](e|ing|ation)|accept(ing)?|permission|grant(ing|s)?)\b/i;
const DUTY = /\b(must|shall|required|obligat|owe|repay|reimburse|bound|forfeit|penalt|binding|dispute|court|governing law)/i;
const ABOUT_DATA = /\b(your|my|the|applicants?'?|candidates?'?|personal) (personal )?(information|data|details)\b|privacy (policy|notice|statement)/i;
const HIRING = /recruit|hiring|applica(nt|tion)|candidate|employment|privacy (policy|notice|statement)|described in/i;
// "such as conducting background checks" only says what a vendor may do. Asking the person to authorize one is different, and is not let through.
const EXAMPLE = /(third part(y|ies)|vendors?|providers?)([^.]*)\((such as|for example|e\.?g\.?,?|including)[^()]*\)/i;

const fine = (sentence) => {
  if (ordinary(sentence)) return true;
  const s = sentence.replace(EXAMPLE, '$1$3');
  if (/background|investigat|screening/i.test(s) || DUTY.test(s)) return false;
  if (/\b(ai|artificial intelligence|automated)\b/i.test(s)) return /\b(human|person|people)\b.{0,40}\b(mak|decid|review)/i.test(s) && !AGREES.test(s); // only when people decide
  if (/\b(sell|sold|sale)\b/i.test(s) && !/\b(not|never) (sell|sold)\b/i.test(s)) return false;
  if (AGREES.test(s)) {
    // Agreeing to how the application's own data is used, and to nothing else in the same breath.
    const m = s.match(/^(yes, )?i (hereby )?(consent to|agree to|accept|acknowledge|understand|understand and agree)( that)? (the )?(processing|collection|use|collection and use|collection, use|information i provide|my (personal )?(information|data))\b(.*)$/i);
    return Boolean(m) && ABOUT_DATA.test(`the ${m[6]} ${s}`) && HIRING.test(s) && !AGREES.test(m[9]) && !/\band (also |i |to |that |for me )/i.test(m[9].replace(/\band for (fraud|recruit|hiring|the hiring|the recruit)/gi, ''));
  }
  // Otherwise it only describes how the company handles the application's data.
  return ABOUT_DATA.test(s) && (HIRING.test(s) || /\bpersonal\b|\b(vendors?|providers?)\b/i.test(s)) && /\b(will|may|does|do|is|are|collects?|uses?|process(es)?|see)\b/i.test(s) && !/\b(i|you) (will|may|shall|am|are)\b/i.test(s);
};

// May this box be ticked on the strength of the standing OK? field.about is the text the box refers to, when it isn't in the label.
// Every sentence has to be one of the ordinary kinds. One that isn't, and the person decides.
export function standingConsent(field, saved = loadStanding()) {
  if (saved.terms !== 'Yes' || field?.type !== 'checkbox' || !field.label) return false;
  const text = [field.about, field.label].filter(Boolean).join('\n').normalize('NFKC').replace(/[\u2018\u2019]/g, "'");
  const around = `${field.section || ''} ${field.step || ''}`;
  // Too long, or cut short on the way here, means part of it was never looked at.
  if (text.length > 4000 || /\.\.\.|\u2026|https?:|www\./i.test(text)) return false;
  if (UNUSUAL.test(text) || UNUSUAL.test(around) || OTHERS.test(around) || isPersonal({ label: text, section: field.section })) return false; // not the page's name: Workday puts its terms on "Voluntary Disclosures"
  if (!SUBJECT.test(text)) return false; // "I agree" or "the statement above", with nothing to say what that is
  return text.split(/(?<=[.!?])\s+|\n+/).map((x) => x.trim()).filter((x) => /[\p{L}\p{N}]/u.test(x)).every(fine);
}
