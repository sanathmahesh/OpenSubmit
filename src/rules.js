// Questions the AI is never allowed to answer on its own. The person has to say the answer.
const ASK = /sponsor|\bvisa\b|\bh-?1b\b|authori[sz](ed|ation)? to work|work authori[sz]|(right|eligib\w*|able|permitted|entitled) to (legally )?work|legally (authori|eligible|permitted|allowed)|work permit|work status|citizen|immigration|background (check|screen|investigation)|drug (test|screen)|criminal|convict|felony|arrest|relocat|willing to move|salary|compensation|remuneration|\bwages?\b|(desired|expected|hourly|target) (pay|rate)|pay (expect|rate|range)|consent|\bagree(ment)?\b|arbitrat|\bpolicy\b|acknowledge|terms (and|&|of)|privacy (policy|notice|statement)|certify|attest|signature|non-?compete|security clearance/i;
// Answers that are asked every time and never written to disk, not even in the picture of the last page.
const PERSONAL = /gender|\bsex\b|\brace\b|\bracial|ethnic|hispanic|latin[oax]\b|disabilit|disabled|veteran|military (service|status)|\bpronouns?\b|sexual orientation|lgbt|transgender|\bage (group|range)\b|religio|marital|date of birth|birth ?date|social security|\bssn\b|passport|driver.?s licen/i;
const PERSONAL_PAGE = /self.?identif|voluntary (disclosure|self)/i;
export const PERSONAL_SOURCE = PERSONAL.source;

// Takes a field or just its label. The label alone is not enough: the disability form
// only says "Please check one of the boxes below", and the subject is in the choices.
// A long list (every university) always holds some word by chance, so only short lists count.
const textOf = (f) => (typeof f === 'string' ? f : [f.section, f.label, ...((f.options || []).length > 40 ? [] : f.options || [])].join(' \n '));
export const isPersonal = (f) => PERSONAL.test(textOf(f)) || PERSONAL_PAGE.test(f.step || '');
export const needsPerson = (f) => ASK.test(textOf(f)) || isPersonal(f);
export const norm = (s) => String(s ?? '').normalize('NFC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}+#.$%]+/gu, ' ').trim();
