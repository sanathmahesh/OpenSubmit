// One file per job site. This file holds what they share: the notes, lists, Yes/No buttons and uploads.
import { norm } from '../rules.js';
import { loadProfile } from '../store.js';
import * as greenhouse from './greenhouse.js';
import * as lever from './lever.js';
import * as ashby from './ashby.js';
import * as smartrecruiters from './smartrecruiters.js';
import * as workable from './workable.js';
import * as icims from './icims.js';

// To add a site: write src/sites/<site>.js with an adapt() function, and add it here.
const SITES = [greenhouse, lever, ashby, smartrecruiters, workable, icims];
const NAMES = ['greenhouse', 'lever', 'ashby', 'smartrecruiters', 'workable', 'icims'];

// shared() runs INSIDE the page, so it must stay self-contained.
// The notes it leaves (data-os-*) are read by scanPage. Nothing a person can see changes.
//   osLabel, osRequired, osSection, osValue   what scanPage should use instead of its own reading
//   osKind   'list' (opens on click, filters as you type), 'yesno' (a pair of buttons), 'file' (an upload whose box is gone)
//   osGroup  on the box around radios or checkboxes      osSkip  not a question
//   osClosed on <html>: the job is closed      osLogin on <html>: this step is the person's (an email to look up, an account)
function shared() {
  const text = (el) => (el?.innerText || '').replace(/\s+/g, ' ').trim();
  const shown = (el) => { if (!el) return false; const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 4 && r.height > 4 && s.visibility !== 'hidden' && s.display !== 'none'; };
  const star = /[*✱]\s*$/;
  const note = (el, o) => { for (const [k, v] of Object.entries(o)) { if (v === undefined || v === false) delete el.dataset[k]; else if (el.dataset[k] !== String(v)) el.dataset[k] = String(v); } };
  const fileName = (el) => (el?.innerText || '').split('\n').map((l) => l.trim()).find((l) => /\.(pdf|docx?|txt|rtf)$/i.test(l)) || '';

  // React-select lists (Greenhouse). The real input is 2 pixels wide, so go by the box around it.
  document.querySelectorAll('.select__control').forEach((c) => {
    const input = c.querySelector('input[role="combobox"], input.select__input');
    if (!input) return;
    const picked = [...c.querySelectorAll('.select__single-value, .select__multi-value__label')].map(text).filter(Boolean);
    note(input, shown(c) ? { osKind: 'list', osValue: picked.join('; '), osSkip: false } : { osSkip: 1 });
  });
  // The same kind of list on other sites, where the class names differ. The box around the tiny input is what a person sees.
  document.querySelectorAll('input[role="combobox"]').forEach((input) => {
    if (input.closest('.select__control') || input.getBoundingClientRect().width > 20) return;
    let c = input.parentElement;
    while (c && c !== document.body && (c.getBoundingClientRect().height < 24 || c.getBoundingClientRect().width < 100)) c = c.parentElement;
    if (!c || c === document.body || !shown(c) || c.querySelectorAll('input:not([type="hidden"]):not([aria-hidden="true"])').length > 1) return;
    const words = [...c.querySelectorAll('*')].filter((e) => !e.children.length && !e.closest('button, svg, [aria-live]') && !/placeholder/i.test(e.className) && !e.matches('input')).map(text).filter(Boolean);
    if (!words.length && !/control|select|combo/i.test(c.className)) return;
    c.setAttribute('data-os-box', '1');
    note(input, { osKind: 'list', osValue: words.join('; ') });
  });
  // The invisible twin that react-select keeps so the browser can check "required".
  document.querySelectorAll('input[aria-hidden="true"][tabindex="-1"]').forEach((i) => { if (i.type !== 'file') note(i, { osSkip: 1 }); });

  return { text, shown, note, fileName, star };
}
// Playwright runs this text in the page, so each site's function arrives whole.
// One that breaks, because a site changed, only loses its own notes. The page is still read, and the AI can do the rest. Returns what broke.
export const adaptPage = `(() => { delete document.documentElement.dataset.osClosed; delete document.documentElement.dataset.osLogin; const broke = []; let t; try { t = (${shared})(); } catch { return ['shared']; } ${SITES.map((s, i) => `try { (${s.adapt})(t); } catch { broke.push(${JSON.stringify(NAMES[i])}); }`).join('\n')} return broke; })()`;

// Some companies show the Greenhouse or Ashby form inside their own page. Returns its address.
export function embeddedForm() {
  const f = [...document.querySelectorAll('iframe')].map((i) => i.src).find((s) => {
    try { const u = new URL(s); return u.protocol === 'https:' && ((/(^|\.)greenhouse\.io$/.test(u.hostname) && /\/embed\/job_app/.test(u.pathname)) || (u.hostname === 'jobs.ashbyhq.com' && u.pathname.length > 1)); } catch { return false; }
  });
  if (f) return f;
  // iCIMS wraps every page of a portal, and the frame holds the same page with in_iframe=1.
  const i = document.querySelector('iframe#icims_content_iframe');
  try { const u = new URL(i.src); if (u.origin === location.origin || (u.protocol === 'https:' && /\.icims\.com$/.test(u.hostname))) return u.href; } catch { /* no frame, or no address yet */ }
  return null;
}

// Every choice showing in an open list, each tagged so it can be clicked.
export function listChoices() {
  const deep = (sel, root = document) => [...(root.shadowRoot ? deep(sel, root.shadowRoot) : []), ...[...root.querySelectorAll('*')].flatMap((e) => [...(e.matches(sel) ? [e] : []), ...(e.shadowRoot ? deep(sel, e.shadowRoot) : [])])];
  const out = [];
  deep('[data-os-choice]').forEach((o) => o.removeAttribute('data-os-choice'));
  deep('.select__option, [role="listbox"] [role="option"], .dropdown-results > div').forEach((o) => {
    const r = o.getBoundingClientRect(); const t = o.innerText.replace(/\s+/g, ' ').trim();
    if (!t || r.height < 5 || o.closest('[aria-label="items selected"]') || /^(loading|searching)\b/i.test(t)) return;
    o.setAttribute('data-os-choice', String(out.length)); out.push(t);
  });
  return out;
}

const STATES = 'Alabama AL Alaska AK Arizona AZ Arkansas AR California CA Colorado CO Connecticut CT Delaware DE Florida FL Georgia GA Hawaii HI Idaho ID Illinois IL Indiana IN Iowa IA Kansas KS Kentucky KY Louisiana LA Maine ME Maryland MD Massachusetts MA Michigan MI Minnesota MN Mississippi MS Missouri MO Montana MT Nebraska NE Nevada NV New_Hampshire NH New_Jersey NJ New_Mexico NM New_York NY North_Carolina NC North_Dakota ND Ohio OH Oklahoma OK Oregon OR Pennsylvania PA Rhode_Island RI South_Carolina SC South_Dakota SD Tennessee TN Texas TX Utah UT Vermont VT Virginia VA Washington WA West_Virginia WV Wisconsin WI Wyoming WY District_of_Columbia DC'
  .split(' ').reduce((a, x, i, l) => (i % 2 ? a : [...a, [norm(x.replace(/_/g, ' ')), norm(l[i + 1])]]), []);
const region = (s) => STATES.find(([full, ab]) => norm(s) === full || norm(s) === ab)?.[0] || norm(s);
const country = (s) => { const n = norm(String(s).replace(/\(?\+\d[\d -]*\)?\s*$/, '')); return /^(usa?|united states( of america)?)$/.test(n) ? 'united states' : n; };

export const isLocation = (label) => /^(current |your )?location( \(city\))?$|^(localisation|lieu|wohnort|standort|ubicación|localização|localidad)( \((ville|stadt|ciudad|cidade)\))?$/i.test(label);
const isPlace = (label) => isLocation(label) || /^city$/i.test(label);
const isState = (label) => /^(state|province)( ?\/ ?(state|province|region|territory))?\W*$/i.test(label);
const isDegree = (label) => /^(type of |level of |highest )?degree( (type|level|name|earned|received|obtained))?\W*$/i.test(label);
const isCountry = (label) => /^country( code)?$/i.test(label);
export const locationOf = (p) => [p.city, p.state].filter(Boolean).join(', ');

// "Pennsylvania (PA)", "US-PA" and "PA" all name one state. Two different names in one choice name none.
const stateIn = (o) => {
  const parts = String(o).split(/[-\u2013\u2014(),]/).map(norm).filter((x) => x && !/^(us|usa|united states)$/.test(x));
  const all = new Set(parts.map((x) => STATES.find(([full, ab]) => x === full || x === ab)?.[0]));
  return all.size === 1 ? { name: [...all][0], coded: parts.every((x) => x.length === 2) } : {};
};
// The level of a degree, and what it is "of". Only finished degrees of one clear level: "Bachelor's or higher" and "Some college" are none.
const LEVELS = { associate: /\bassociates?\b/i, bachelor: /\bbachelors?\b/i, master: /\bmasters?\b/i, doctorate: /\b(doctorate|doctor of philosophy)\b/i };
const SHORT = { AA: ['associate', 'arts'], BS: ['bachelor', 'science'], BSC: ['bachelor', 'science'], BA: ['bachelor', 'arts'], BBA: ['bachelor', 'business administration'], BENG: ['bachelor', 'engineering'], BE: ['bachelor', 'engineering'], BFA: ['bachelor', 'fine arts'], MS: ['master', 'science'], MSC: ['master', 'science'], MA: ['master', 'arts'], MBA: ['master', 'business administration'], MENG: ['master', 'engineering'], MFA: ['master', 'fine arts'], PHD: ['doctorate', 'philosophy'] };
const degreeIn = (x) => {
  const t = String(x).replace(/['\u2019]/g, '').replace(/\./g, '');
  if (/\b(some|or|in progress|pursuing|candidate|current(ly)?|expected|incomplete|not|no|higher|above|equivalent|post|pre|double|dual|joint)\b/i.test(t)) return {};
  const said = Object.entries(LEVELS).filter(([, re]) => re.test(t)).map(([l]) => l);
  const short = (t.match(/\b[A-Z][A-Za-z]{1,3}\b/g) || []).map((w) => SHORT[w.toUpperCase()]).filter(Boolean);
  const levels = new Set([...said, ...short.map(([l]) => l)]);
  const of = new Set([t.match(/\bof (fine arts|business administration|applied science|\w+)/i)?.[1].toLowerCase(), ...short.map(([, k]) => k)].filter(Boolean));
  return levels.size === 1 && of.size < 2 ? { level: [...levels][0], of: [...of][0] } : {};
};
// "Bachelor of Science" is a "BS", or a plain "Bachelor's Degree" where the list has nothing closer. It is never a "Bachelor of Arts".
function pickDegree(want, options) {
  const w = degreeIn(want); if (!w.level) return [];
  const level = options.map((o) => ({ o, ...degreeIn(o) })).filter((d) => d.level === w.level);
  const exact = w.of ? level.filter((d) => d.of === w.of) : [];
  return (exact.length ? exact : level.filter((d) => !d.of)).map((d) => d.o);
}

// The same place, country, state or degree written another way ("PA" and "Pennsylvania") is a match. A different one never is.
export function pickPlace(label, want, options) {
  let hits = [];
  if (isPlace(label)) {
    const w = String(want).split(',').map((x) => x.trim()).filter(Boolean);
    if (w.length < 2) return null; // a city name alone is not enough to know which one
    hits = options.filter((o) => { const g = o.split(',').map((x) => x.trim()); return norm(g[0]) === norm(w[0]) && region(g[1] || '') === region(w[1]) && (!w[2] || !g[2] || country(g[2]) === country(w[2])); });
  } else if (isState(label)) {
    // Two letters alone mean a US state only in a list of US states: WA is also in Australia.
    const all = options.map((o) => ({ o, ...stateIn(o) })); const american = all.filter((x) => x.name).length >= 10;
    hits = all.filter((x) => x.name && x.name === region(want) && (!x.coded || american)).map((x) => x.o);
  } else if (isDegree(label)) hits = pickDegree(want, options);
  else if (isCountry(label)) hits = options.filter((o) => country(o) === country(want));
  return hits.length === 1 ? hits[0] : null;
}

// What to type to find it. A list of full names finds nothing for "PA".
export const toType = (label, want) => (isPlace(label) ? want.split(',')[0] : isState(label) ? region(want) : want);

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
// Greenhouse asks for the month and the year of a date in separate boxes.
export function datePart(label, v) {
  if (!v || !/date|month|year/i.test(label)) return v;
  const m = String(v).match(/^(\d{1,2})\/(\d{4})$/);
  if (/month/i.test(label)) return m ? MONTHS[m[1] - 1] : '';
  return /year/i.test(label) ? String(v).slice(-4) : v;
}

// Pick from a list that opens when clicked and filters as you type.
// Never presses Enter: on these sites Enter takes whatever is highlighted, or sends the form.
export async function fillList(h, f, value, pick) {
  const r = await fillListOnce(h, f, value, pick);
  // Some location boxes only know countries, so a city finds nothing there.
  const home = loadProfile()?.country;
  if (r.ok || r.options?.length || Array.isArray(value) || !home || !isPlace(f.label) || norm(value) !== norm(locationOf(loadProfile()))) return r;
  const byCountry = await fillListOnce(h, { ...f, label: 'Country' }, home, pick);
  return byCountry.ok ? byCountry : r;
}
async function fillListOnce(h, f, value, pick) {
  const all = Array.isArray(value) ? value : [value];
  const got = [];
  for (const want of all.map(String)) {
    const choose = (options) => pick(want, options) || pickPlace(f.label, want, options);
    await h.scan({ mark: f.id });
    let input = h.at('field');
    const box = (await input.evaluateHandle((el) => el.closest('.select__control, [data-os-box]') || el)).asElement();
    await box.scrollIntoViewIfNeeded(); await box.click();
    await h.page.waitForTimeout(250);
    let options = await h.page.evaluate(listChoices);
    let o = choose(options);
    // iCIMS: what was clicked is a link, and the box to type in is inside the open list.
    if (!o && !(await input.evaluate((el) => el.matches('input, textarea')))) input = h.page.locator('.dropdown-search:visible').first();
    const typing = (await input.count()) > 0 && (await input.isEditable().catch(() => false)); // some lists cannot be typed in
    if (!o && typing) {
      const before = options.join('|');
      const typed = toType(f.label, want);
      await input.fill(''); await input.pressSequentially(typed, { delay: 25 });
      for (let i = 0, last = null; i < 25 && !o; i++) {
        await h.page.waitForTimeout(200);
        const now = await h.page.evaluate(listChoices);
        if (now.length) options = now;
        const key = now.join('|');
        if (now.length && key === last && key !== before) o = choose(now); // let the list settle first
        if (!o && now.length && key === last && key !== before && i > 8) break;
        last = key;
      }
    }
    if (!o) {
      if (typing) await input.fill('').catch(() => {}); await h.closeLists();
      return { ok: false, why: options.length ? 'not one of the options' : 'the list had nothing for this. If it asks for a place, it may only take a country', options: options.slice(0, 20) };
    }
    // The list may redraw between reading and clicking, so find the same choice again rather than wait.
    let clicked = false;
    for (let i = 0; i < 5 && !clicked; i++) {
      const at = (await h.page.evaluate(listChoices)).indexOf(o);
      if (at >= 0) clicked = await h.page.locator(`[data-os-choice="${at}"]`).first().click({ timeout: 1000 }).then(() => true, () => false);
      if (!clicked) await h.page.waitForTimeout(200);
    }
    if (!clicked) { await h.closeLists(); return { ok: false, why: 'the list kept changing, so nothing was picked' }; }
    await h.page.waitForTimeout(250);
    got.push(o);
  }
  await h.closeLists();
  return { ok: true, picked: Array.isArray(value) ? got : got[0] };
}

export async function fillYesNo(h, f, value) {
  const want = /^(yes|true)$/i.test(String(value)) ? 'Yes' : /^(no|false)$/i.test(String(value)) ? 'No' : null;
  if (!want) return { ok: false, why: 'answer Yes or No', options: ['Yes', 'No'] };
  if (f.value !== want) await h.at('field').locator('button').filter({ hasText: new RegExp(`^\\s*${want}\\s*$`, 'i') }).click();
  return { ok: true, picked: want };
}

// Lever reads the resume after it arrives and fills boxes by itself. Wait for that before typing.
export async function waitForUpload(h) {
  for (let i = 0; i < 60; i++) {
    const busy = await h.page.evaluate(() => [...document.querySelectorAll('.resume-upload-working, .resume-upload-label-working')].some((e) => e.getBoundingClientRect().height > 0));
    if (!busy) break;
    await h.page.waitForTimeout(250);
  }
  await h.page.waitForTimeout(300);
}
