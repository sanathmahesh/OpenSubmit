// Questions the AI is never allowed to answer on its own. The person has to say the answer.
const ASK = /sponsor|\bvisa\b|authori[sz]ed? to work|work authori[sz]|right to work|work permit|citizen|immigration|background check|drug (test|screen)|criminal|convict|felony|relocat|salary|compensation|pay expect|consent|\bagree\b|terms and conditions|certify|signature|date of birth|social security|\bssn\b|passport|driver.?s licen|non-?compete/i;
const PERSONAL = /gender|\bsex\b|\brace\b|ethnic|hispanic|latino|latinx|disabilit|veteran|pronoun|sexual orientation|religion/i;

export const isPersonal = (label) => PERSONAL.test(label);
export const needsPerson = (label) => ASK.test(label) || PERSONAL.test(label);
export const norm = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9+#.$%]+/g, ' ').trim();
