// Decides whether a reworded resume line still says only what the original line said. No AI here.
// It fails closed: a word that is not in the original line has to be on a short list of harmless ones,
// so a new skill, number, employer or "led" can't get through by being left off a list of bad words.
// It can't judge meaning, so the person still sees every change. See checkLine for what it looks at.

const list = (s) => new Set(s.trim().split(/\s+/));
// Words that only join other words together. "over", "all", "first", "only" and "every" are missing on purpose: they are claims.
const JOIN = list(`a an the and of in on for to with by from as at that which who where while when using via through into its it their this these those
  is are was were be been has have had so then also both between within per during`);
// Different ways to say the same action. Each word here can stand for the others in its row.
const SAME = ['build develop create implement make', 'improve enhance', 'reduce cut decrease lower', 'increase raise grow boost', 'use utilize leverage', 'fix resolve', 'help assist support contribute aid', 'begin start', 'show demonstrate', 'analyze analyse'];
const IRREGULAR = { built: 'build', made: 'make', grew: 'grow', grown: 'grow', led: 'lead', wrote: 'write', written: 'write', ran: 'run', began: 'begin', begun: 'begin', shown: 'show', taught: 'teach', drove: 'drive', driven: 'drive', oversaw: 'oversee', won: 'win', spoke: 'speak', sold: 'sell' };
// Short and long names of the same thing, so a line can match the wording in a job post.
const NAMES = [['machine learning', 'ml'], ['artificial intelligence', 'ai'], ['natural language processing', 'nlp'], ['large language models?', 'llm'], ['llms', 'llm'], ['amazon web services', 'aws'], ['google cloud platform', 'gcp'], ['google cloud', 'gcp'],
  ['kubernetes', 'k8s'], ['javascript', 'js'], ['typescript', 'ts'], ['postgresql', 'postgres'], ['golang', 'go'], ['node\\.?js', 'node'], ['react\\.?js', 'react'], ['vue\\.?js', 'vue'], ['user interfaces?', 'ui'], ['user experience', 'ux'], ['continuous integration', 'ci'],
  ['application programming interfaces?', 'api'], ['databases?', 'db'], ['quality assurance', 'qa']].map(([a, b]) => [new RegExp(`(?<![\\p{L}\\p{N}])${a}(?![\\p{L}\\p{N}+#])`, 'giu'), b]);
const COUNT = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 };

const stem1 = (w) => {
  w = IRREGULAR[w] || w;
  if (/[+#.\d]/.test(w) || w.length < 4) return w === 'use' ? 'us' : w;
  let s = w.replace(/ies$/, 'y').replace(/ied$/, 'y').replace(/(?<=..)(ing|ed|es|s|e)$/, '');
  if (/(.)\1$/.test(s)) s = s.slice(0, -1);
  return s;
};
const ROW = new Map(SAME.flatMap((r) => r.split(' ').map((w) => [stem1(w), stem1(r.split(' ')[0])])));
const root = (w) => ROW.get(stem1(w)) || stem1(w);
const roots = (s) => new Set(s.trim().split(/\s+/).map(root));

// These words make a claim smaller. Taking one out makes it bigger, so they have to stay.
const SOFTER = {
  'who did the work': roots('help assist support contribute aid participate shadow observe collaborate together jointly pair co intern volunteer member part'),
  'how sure or how much': roots('nearly almost about approximately approx around roughly up estimated projected expected potentially partially some several'),
  'whether it was finished or real': roots('plan propose proposal attempt try prototype draft mock simulate toy demo experiment explore pilot future ongoing progress pending'),
  'the level': roots('basic beginner familiar familiarity exposure introductory intermediate learn learning study course coursework class tutorial training bootcamp conversational'),
  'a "not"': roots("not no without never except unable failed cannot didn't wasn't"),
};
const LEVEL = roots('expert advanced proficient fluent native familiar familiarity basic beginner intermediate conversational working');
const HELPED = SOFTER['who did the work'];
// Leading with one of these claims the whole thing, so the original line has to lead with it too.
const IN_CHARGE = roots('lead manage own direct head supervise found cofound drive spearhead launch oversee train teach mentor coach chair run architect design invent pioneer initiate establish win sell close');
// Ordinary words that are also the names of tools.
const TOOL_OR_WORD = list('go swift rust spark express react flask ruby ray dash salt chef puppet excel word access outlook teams linear notion segment');

const NUM = /([$€£])?(\d[\d,]*(?:\.\d+)?)\s*(%|percent\b|million\b|billion\b|thousand\b|bn|[kmbx+])?(?![\p{L}\d])/giu;
const TIMES = { k: 1e3, thousand: 1e3, m: 1e6, million: 1e6, b: 1e9, bn: 1e9, billion: 1e9 };

// A line as a list of numbers, words and breaks.
export function tokens(line) {
  let s = String(line ?? '').normalize('NFKC').replace(/[\u2018\u2019]/g, "'").replace(/[\u2010\u2011]/g, '-');
  const nums = []; const names = [];
  for (const [re, short] of NAMES) s = s.replace(re, (m) => { names.push([short, m]); return ` \u0002${names.length - 1}\u0002 `; });
  s = s.replace(NUM, (m, cur, n, unit, at, all) => {
    if (all[at - 1] === '\u0002' || all[at + m.length] === '\u0002') return m;
    if (at && /[\p{L}\d.]/u.test(all[at - 1]) && !cur) return m; // part of a name, like p99 or v2.1
    const u = (unit || '').toLowerCase(); const v = Number(n.replace(/,/g, '')) * (TIMES[u] || 1);
    nums.push(`${cur || ''}${v}${u === 'percent' ? '%' : TIMES[u] ? '' : u}`); return ` \u0001${nums.length - 1}\u0001 `;
  });
  const out = [];
  for (const m of s.matchAll(/\u0001(\d+)\u0001|\u0002(\d+)\u0002|(\.?[\p{L}\p{N}][\p{L}\p{M}\p{N}+#.'%$]*)|([,;:()|\u2013\u2014]|\s-\s)|~/gu)) {
    if (m[1]) out.push({ kind: 'num', t: nums[m[1]], show: nums[m[1]] });
    else if (m[2]) { const [short, show] = names[m[2]]; out.push({ kind: 'word', t: root(short), low: short, show, join: false }); }
    else if (m[3]) {
      const show = m[3].replace(/[.']+$/, '').replace(/'s$/i, ''); const low = show.toLowerCase();
      if (COUNT[low]) out.push({ kind: 'num', t: String(COUNT[low]), show });
      else out.push({ kind: 'word', t: root(low), low, show, join: JOIN.has(low) });
    } else if (m[0] === '~') out.push({ kind: 'word', t: root('about'), low: 'about', show: '~' });
    else out.push({ kind: 'break' });
  }
  return out;
}
const content = (ts) => ts.filter((x) => x.kind === 'word' && !x.join);
// Which part of the sentence each number belongs to, and what comes right after it.
const parts = (ts) => {
  const out = [[]];
  for (const x of ts) { if (x.kind === 'break' || ['and', 'while', 'plus'].includes(x.low)) out.push([]); else out.at(-1).push(x); }
  return out.filter((p) => p.length);
};
// The closest words to a number say what it measures.
const near = (p, i) => {
  const all = p.map((x, j) => [x, Math.abs(j - i)]).filter(([x]) => x.kind === 'word' && !x.join);
  const least = Math.min(...all.map(([, d]) => d));
  return all.filter(([, d]) => d === least).map(([x]) => x.t);
};
const numbers = (ts) => parts(ts).flatMap((p, clause) => p.flatMap((x, i) => (x.kind !== 'num' ? [] : [{
  n: x.t, clause, words: new Set(content(p).map((w) => w.t)),
  near: near(p, i),
  next: p[i + 1]?.kind === 'word' && !p[i + 1].join ? p[i + 1].t : null, after: content(p.slice(i + 1)).slice(0, 3).map((w) => w.t),
}])));

// Returns the reasons the new line says something the original doesn't. An empty list means it's fine.
// extra: words that are true for this line anyway, such as the company it belongs to.
export function checkLine(text, source, { extra = '', letter = false } = {}) {
  const why = [];
  if (/[\p{Cc}\p{Cf}]/u.test(text)) return ['it has line breaks or hidden characters'];
  const now = tokens(text); const was = tokens(source);
  const mine = content(now); const theirs = content(was);
  if (!mine.length) return ['it is empty'];
  if (text.length > source.length * 1.5 + (letter ? 120 : 40)) why.push('it is much longer than the original line');
  const had = new Set(theirs.map((x) => x.t)); const free = new Set(content(tokens(extra)).map((x) => x.t));
  const shown = new Set(was.filter((x) => x.show).map((x) => x.show));

  const added = now.filter((x) => {
    if (x.kind !== 'word') return false;
    if (x.join) return x.show.length > 1 && x.show === x.show.toUpperCase() && !shown.has(x.show); // "it" is not "IT"
    if (free.has(x.t)) return false;
    if (!had.has(x.t)) return true;
    return TOOL_OR_WORD.has(x.low) && /^\p{Lu}/u.test(x.show) && x !== mine[0] && !theirs.some((w) => w.t === x.t && /^\p{Lu}/u.test(w.show));
  });
  if (added.length) why.push(`not in the original line: ${[...new Set(added.map((x) => x.show))].join(', ')}`);

  const a = numbers(now); const b = numbers(was);
  for (const x of a) {
    const same = b.filter((y) => y.n === x.n);
    if (!same.length) { if (!numbers(tokens(extra)).some((y) => y.n === x.n)) why.push(`the number ${x.n} is not in the original line`); continue; }
    const fits = same.some((y) => (!y.words.size || (x.near.length ? x.near.some((w) => y.words.has(w) || free.has(w)) : b.length < 2)) && (!x.next || (y.next ? y.after.includes(x.next) : y.words.has(x.next) || !y.words.size || b.length < 2)));
    if (!fits) why.push(`the number ${x.n} is about something else in the original line`);
  }
  const order = (ns, only) => ns.filter((x) => only.has(x.n)).map((x) => x.n).join(' ');
  for (const c of new Set(b.map((x) => x.clause))) {
    const here = b.filter((x) => x.clause === c); const set = new Set(here.map((x) => x.n));
    if (here.length > 1 && here.every((x) => a.some((y) => y.n === x.n)) && order(a, set) !== order(here, set)) why.push('the numbers are in a different order');
  }

  const has = new Set(mine.map((x) => x.t));
  for (const [what, words] of Object.entries(SOFTER)) {
    // "with a team" shares the credit. "for 12 internal teams" doesn't.
    const need = new Set(theirs.filter((x) => words.has(x.t) || (words === HELPED && /^(team|group)$/.test(x.low))).map((x) => x.t));
    const gone = [...need].filter((w) => !has.has(w));
    if (gone.length) why.push(`it drops ${theirs.filter((x) => gone.includes(x.t)).map((x) => `"${x.show}"`).join(', ')}, which says ${what}`);
  }
  if (theirs.some((x) => LEVEL.has(x.t)) && theirs.map((x) => x.t).join(' ') !== mine.filter((x) => !free.has(x.t) || had.has(x.t)).map((x) => x.t).join(' ')) why.push('the original line gives skill levels, so keep it as it is');

  const first = mine.find((x) => had.has(x.t)); const lead = theirs[0];
  if (first && lead && first.t !== lead.t) {
    if (IN_CHARGE.has(first.t)) why.push(`it starts with "${first.show}", but the original line doesn't`);
    if (HELPED.has(lead.t)) why.push(`the original line starts with "${lead.show}", so this has to as well`);
  }
  return [...new Set(why)];
}

// Cover letter sentences that aren't about the person's past: why this job, what they'd like to do.
// They may use words from the job post, but may not say anything about what the person has, did or knows.
const LETTER = list(`i want would like love hope look forward interested excited apply applying application drawn enjoy join joining learn more about hear hearing talk talking discuss
  role job position team company work working because what why how your you here there kind part next do doing be being help build building problem problems product products people mission thank time
  considering consideration chance opportunity welcome glad happy am i'd i'm can could will me very really most much well together toward towards one other such or if but not just`);
const ABOUT_ME = /\b(my|mine|myself|our|ours|we|us|we're|we've|background|experienced?|skill(s|ed)?|expert(ise)?|proven|record|qualif\w+|strong|fits?|match(es|ed)?|years?|degrees?|history|knowledge|career|credentials?|certifi\w+|graduat\w+)\b/i;
const I_MAY = /^i(?:'d| would| want| hope| look| am (?:applying|interested|excited|drawn|glad|happy)|'m (?:applying|interested|excited|drawn|glad|happy))\b/i;
export function checkHope(text, posting) {
  const why = [];
  if (/[\p{Cc}\p{Cf}]/u.test(text)) return ['it has line breaks or hidden characters'];
  const claim = ABOUT_ME.exec(text.replace(/\u2019/g, "'")); if (claim) why.push(`"${claim[0]}" makes it about the person's past, so give the resume line it comes from`);
  for (const m of text.replace(/\u2019/g, "'").matchAll(/(?<![\p{L}'])i(?=['\s])[^.!?]*/giu)) if (!I_MAY.test(m[0])) why.push(`"${m[0].split(/\s+/).slice(0, 3).join(' ')}" says something about the person, so give the resume line it comes from`);
  const ok = new Set(tokens(posting).filter((x) => x.kind !== 'break').map((x) => x.t));
  const extra = tokens(text).filter((x) => x.kind !== 'break' && !x.join && !ok.has(x.t) && !LETTER.has(x.low));
  if (extra.length) why.push(`not in the job post: ${[...new Set(extra.map((x) => x.show))].join(', ')}`);
  return [...new Set(why)];
}
