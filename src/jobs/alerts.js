// Which LinkedIn job alerts the person should turn on. An alert only covers the search it was saved from,
// so this turns the saved search into a short list of LinkedIn searches. The person opens each link in their
// own browser and switches the alert on. OpenSubmit never opens LinkedIn.
import { read, write } from './files.js';
import { fold, titleFit } from './match.js';
import { need } from './search.js';

// LinkedIn has a limit on active alerts but doesn't publish it. Guides say 10 or 20, so this stays at 10 unless asked.
export const MOST = 10;

// Other ways to write the same title. Only wordings that the ranking also counts as this title,
// so a job is never emailed and then thrown away for its title.
const SWAPS = [
  [/\bsoftware engineer\b/, 'software developer'], [/\bsoftware developer\b/, 'software engineer'],
  [/\b(web|frontend|front end|backend|back end|fullstack|full stack|mobile|ios|android|java|python|net) engineer\b/, '$1 developer'], [/\b(web|frontend|front end|backend|back end|fullstack|full stack|mobile|ios|android|java|python|net) developer\b/, '$1 engineer'],
  [/\bmachine learning\b/, 'ml'], [/\bml\b/, 'machine learning'], [/\bqa\b/, 'quality assurance'], [/\bquality assurance\b/, 'qa'],
  [/\bux\b/, 'user experience'], [/\buser experience\b/, 'ux'], [/\bui\b/, 'user interface'], [/\buser interface\b/, 'ui'],
];
export function wordings(title) {
  const t = fold(title); const out = [];
  for (const [re, to] of SWAPS) { const w = t.replace(re, to); if (w !== t && !out.includes(w) && titleFit(w, [title]) && titleFit(title, [w])) out.push(w); }
  return out;
}

const link = (a) => `https://www.linkedin.com/jobs/search/?${new URLSearchParams({ keywords: a.keywords, location: a.place, ...(a.remote ? { f_WT: '2' } : {}) })}`;
const key = (a) => [fold(a.keywords), fold(a.place), a.remote ? 'remote' : ''].join('|');

export function planAlerts(s, most = MOST) {
  const spots = [];
  if (s.remote !== 'only') for (const p of s.places.length ? s.places : s.countries) spots.push({ place: p, remote: false });
  // With no places picked, the whole-country alert already includes remote jobs.
  if (s.remote === 'only' || (s.remote === 'yes' && s.places.length)) for (const c of s.countries) spots.push({ place: c, remote: true });
  if (!spots.length) spots.push({ place: 'Worldwide', remote: s.remote === 'only' });
  // The person's own titles come first, in every place. Other wordings fill what is left.
  const seen = new Set(); const all = [];
  for (const words of [s.titles, s.titles.flatMap(wordings)]) for (const w of words) for (const x of spots) {
    const a = { keywords: w, ...x }; if (seen.has(key(a))) continue; seen.add(key(a)); all.push(a);
  }
  return { alerts: all.slice(0, most), left_out: all.slice(most) };
}

// A copied email usually loses its links, and with them the jobs that are only on LinkedIn.
const EMAIL = 'When an alert email arrives, save it as a file (in Gmail: the three dots, then Download message) and give your AI the file. Pasting the text works too, but links can get lost.';
export function linkedinAlerts({ turned_on = [], turned_off = [], most = MOST } = {}) {
  const { alerts, left_out } = planAlerts(need(), most);
  const bad = [...turned_on, ...turned_off].filter((n) => !alerts[n - 1]);
  if (bad.length) throw new Error(`There is no alert number ${bad.join(', ')}. The list has ${alerts.length}.`);
  const on = read('alerts.json', {});
  if (turned_on.length || turned_off.length) {
    for (const n of turned_on) on[key(alerts[n - 1])] = { ...alerts[n - 1], at: Date.now() };
    for (const n of turned_off) delete on[key(alerts[n - 1])];
    write('alerts.json', on);
  }
  const planned = new Set([...alerts, ...left_out].map(key)); const text = (a) => `${a.keywords}, ${a.place}${a.remote ? ', remote' : ''}`;
  const old = Object.entries(on).filter(([k]) => !planned.has(k)).map(([, a]) => text(a));
  const to = alerts.filter((a) => !on[key(a)]).length;
  return {
    alerts: alerts.map((a, i) => ({ n: i + 1, keywords: a.keywords, place: a.place, ...(a.remote ? { remote: true } : {}), on: Boolean(on[key(a)]), link: link(a) })),
    ...(left_out.length ? { left_out: left_out.map(text) } : {}),
    ...(old.length ? { no_longer_needed: old } : {}),
    how: to ? ['Sign in to LinkedIn in your own browser and open the link. Check that the title, the place and Remote match. If not, set them by hand.', 'Add no other filters: jobs with missing details would drop out, and OpenSubmit filters them anyway.', 'Turn on the job alert switch on the results page.', 'Open Manage alerts and choose Daily and Email.', EMAIL] : [`Every alert is on. ${EMAIL}`],
    limits: `Alerts don't cover every job: only what LinkedIn matches to these searches and puts in the email. LinkedIn also limits how many alerts can be on. If it refuses a new one, stop there: the list is in order of importance.`,
  };
}
// For the list of what a search can't see.
export function alertsGap() {
  const { alerts } = linkedinAlerts(); const on = alerts.filter((a) => a.on).length;
  return { source: 'LinkedIn', why: `LinkedIn forbids automated reading and can limit accounts that do it, so OpenSubmit never opens it. Its jobs come from alert emails the user saves or pastes. ${on} of ${alerts.length} suggested alerts are on${on < alerts.length ? ' (linkedin_alerts shows the rest)' : ''}. Anything LinkedIn does not email is only found if it is also on the employer's own board.` };
}
