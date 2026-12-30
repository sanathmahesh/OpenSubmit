// Decides which questions only the person can answer. When unsure it asks: one extra question
// costs a few seconds, a wrong answer about a visa or a salary can cost the job.

const any = (...parts) => new RegExp(parts.map((p) => p.source).join('|'), 'i');

// Consent, terms and signatures. The person has to see the words themselves, each time.
export const CONSENT = any(
  /consent|\bagree|acknowledg|\bterms\b|privacy|\bpolicy\b|\bgdpr\b|\bccpa\b|data (process|protect|retention)|\bcertify\b|\battest|\baffirm\b|\bhereby\b|declaration|\bdeclare\b|\bi (understand|confirm|accept|authori[sz]e|have read|give|permit|allow|certify)\b|\bauthori[sz]e\b|permission|\bby (checking|clicking|ticking|selecting|signing|submitting|providing|applying|typing)\b|true,? (and|&) |accurate (and|&) |(true|accurate|complete|correct) to the best/,
  /signature|\be-?sign|\bsign (here|below)|type your (full |legal )*name|\binitials?\b|arbitrat|non-? ?(compete|disclosure|solicit)|\bnda\b|restrictive covenant|conflicts? of interest|\bwaive|code of conduct/,
  /\bopt[ -]?(in|out)\b|talent (community|pool|network)|job alerts|newsletter|text messages?|\bsms\b|whatsapp|marketing (e-?mails?|communications?|messages?|materials?)|receive.{0,30}(e-?mails?|updates?|communications?|messages?|calls)|(may|can) (we|i) (contact|keep|share|store|record)|contact me|(keep|retain|store|share) my\b/,
);
// Questions the AI is never allowed to answer on its own. The person has to say the answer.
const ASK = any(
  // Visas and the right to work
  /sponsor|\bvisas?\b|\bh-? ?[12]-?b\b|\b(f|j|l|o|e)-?1\b.{0,20}(status|visa|student)|\b(opt|cpt|ead|stem opt)\b|green card|permanent residen|\bi-?9\b|e-?verify/,
  /\bauthori[sz]ed\b|authori[sz]ation.{0,40}(work|employ)|(work|employ\w*).{0,20}authori[sz]|\b(legally|lawfully)\b|\beligib|(right|able|permitted|entitled)[ -]to[ -](legally |lawfully )?(work|be employed)\b(?! (with|under|on|well|independently|in a))/,
  /work(ing)? (permit|rights?|status)|citizen|immigra|nationality|\bu\.?s\.? persons?\b|export control|\bitar\b|clearance/,
  // Background checks
  /background.{0,20}(check|screen|investigat|verif|inquir)|(credit|reference|police|dbs|vetting) (check|history|report)|consumer report|drug|substance (test|screen|abuse)|criminal|convict|felon(y|ies)|misdemean|\barrest|offen[cs]es?\b|(plead|pled|pleaded) |no contest|pending charges|charged with|fingerprint|polygraph|debarred|driving record|motor vehicle record|ever been (terminated|fired|discharged|dismissed|asked to (leave|resign))/,
  // Moving
  /relocat|\b(willing|able|open|prepared|happy|comfortable|ready|plan\w*|need|want)\b.{0,15}\b(move|moving|commut\w*|travel\w*)\b|\bcommut(e|ing)\b|\b(work\w*|come)\b.{0,30}\b(on-?site|in[ -]office|in[ -]person|hybrid)\b/,
  // Money
  /salar(y|ies)|compensation|\bcomp (expect|range|requirement|target)|\btotal comp\b|remunerat|\bwages?\b|\bpay\b|\bctc\b|\bote\b|\bincome\b|\bstipend\b|(hourly|daily|day|bill|billing|your|desired|expected|target|minimum|contract)( \w+)? rate\b|rate expect|how much.{0,40}(earn|make|paid)|(financial|money|monetary|package) expect|(expected|current|desired) (package|earnings|bonus)/,
  CONSENT,
  // Legal age, and titles that give away gender or marriage
  /\b(1[68]|21)\b.{0,12}(years|older|over|age)|(over|least|above) (the age of )?(1[68]|21)\b|\blegal(ly)? (\w+ )?age\b|\bage to work\b|\bworking age\b|\bminimum age\b|salutation|honorific/,
  // The same subjects in German, French, Spanish and Portuguese
  /gehalt|\bvisum\b|arbeitserlaubnis|aufenthalts|umzug|einwillig|datenschutz|staatsangeh|salaire|r[ée]mun[ée]ration|pr[ée]tentions|autorisation de travail|permis de travail|d[ée]m[ée]nag|consentement|j.accepte|casier judiciaire|salari|remunera[cç]|permiso de trabajo|autoriza[cç]|antecedentes|consentimiento|consentimento|acepto|aceito|mudar-se|mudarse/,
);
// Answers that are asked every time and never written to disk, not even in the picture of the last page.
const PERSONAL = any(
  /gender|\bsex\b|sexual|\btrans(gender|sexual)?\b|non-?binary|\bcis\b|lgbt|\bpronouns?\b|\bidentify as\b/,
  /\braces?\b(?! conditions?)|\bracial|ethnic|hispanic|latin[oaex]\b|national origin|ancestry|\btribal\b|\bcaste\b|underrepresented|under-represented/,
  /disabilit|disabled|handicap|impairment|neurodiver|(medical|health|mental|chronic) (condition|health|illness)|accommodat|\bdeaf\b|\bpregnan/,
  /veteran|\bmilitary\b|armed forces|active duty|national guard|reservist|\bdd-?214\b/,
  /religio|marital|\bmarried\b|\bdate of birth\b|\bdob\b|birth ?(date|day)|year of birth|place of birth|\bage (range|group|bracket)|\byour age\b|how old are you|^age$/,
  /social security|social insurance|national insurance|\bssn\b|tax(payer)? id|passport|driver.{0,2}s? licen|self[ -]?identif|demographic|socio-?economic/,
  /geschlecht|behinder|\bsexe\b|\bhandicap|g[ée]nero|discapaci|defici[eê]ncia|\braza\b|\bra[cç]a\b|etnia|date de naissance|geburtsdatum|fecha de nacimiento|data de nascimento/,
);
const PERSONAL_PAGE = /self.?identif|voluntary|demographic|\beeoc?\b|equal (employment )?opportunit|diversity|inclusion|disabilit|veteran/i;
export const PERSONAL_SOURCE = PERSONAL.source;

// Some forms say nothing useful in the question, so the choices have to give it away.
const PERSONAL_CHOICE = /^((fe)?male|(wo)?man|black|white|caucasian|asian|native american|(american )?indian or alaska.*|native hawaiian.*|two or more.*|black or african.american.*|asian (\(|or ).*|white \(.*)$|\b(prefer|decline|choose|wish|want) not to (say|answer|disclose|identify|self|specify|respond|state)|don.t (wish|want) to (answer|say|disclose|identify)|\bdo not (wish|want) to (answer|say|disclose|identify)|decline to (say|answer|self|identify|state|disclose)/i;
const TITLE_CHOICE = /^(mrs?|ms|miss|mx)\.?$/i;
// "Please select" and "Yes / No" could be about anything, so the person looks.
const VAGUE = /^(please )?(select|choose|check|tick|mark|pick|answer|indicate)( (one|an?|all|the|of|your|from|any|boxe?s?|options?|answers?|choices?|below|following|that|appl(y|ies|icable)|these|response))*[ .:]*$|^(yes|no|true|false)( ?\/ ?(yes|no|true|false))*$|^(question|response|answer|field|untitled)?[ #]*\d*[ .:]*$/i;

// Forms write the same words in many ways: curly quotes, odd dashes and spaces, invisible characters, visa_status, visaStatus.
const plain = (s) => String(s ?? '').normalize('NFKC').replace(/[\u00ad\u034f\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, '')
  .replace(/[\u2018\u2019\u02bc`´]/g, "'").replace(/[\u2010-\u2015\u2212]/g, '-').replace(/([\p{Ll}\d])(\p{Lu}\p{Ll})/gu, '$1 $2').replace(/[_\s]+/g, ' ').trim();

// Takes a field or just its label. The label alone is not enough: the disability form
// only says "Please check one of the boxes below", and the subject is in the choices.
const read = (f) => (typeof f === 'string' ? { label: plain(f), section: '', step: '', choices: [] }
  : { label: plain(f.label), section: plain(f.section), step: plain(f.step), choices: (f.options || []).map(plain) });
// One choice is enough in a short list. In a long one, such as every college major, a stray "Gender Studies" says nothing.
const about = (re, { label, section, choices }) => re.test(label) || re.test(section) || choices.filter((c) => re.test(c)).length > (choices.length > 15 ? choices.length / 4 : 0);

const personal = (q) => about(PERSONAL, q) || PERSONAL_PAGE.test(q.step) || PERSONAL_PAGE.test(q.section) || about(PERSONAL_CHOICE, { ...q, label: '', section: '' });
const asks = (q, type) => about(ASK, q) || VAGUE.test(q.label)
  || q.label.length > 400 // legal text, and scanPage may have cut out the part that matters
  || about(TITLE_CHOICE, { ...q, label: '', section: '' })
  // A lone box that starts with "I ..." is a promise made in the person's name.
  || (type === 'checkbox' && /^(yes,? )?(i|we|by)\b/i.test(q.label) && !/^i (currently|still|presently) /i.test(q.label));

export const isPersonal = (f) => personal(read(f));
export const needsPerson = (f) => { const q = read(f); return asks(q, f?.type) || personal(q); };
export const norm = (s) => String(s ?? '').normalize('NFC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}+#.$%]+/gu, ' ').trim();
