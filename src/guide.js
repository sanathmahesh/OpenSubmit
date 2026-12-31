// For sites OpenSubmit doesn't know, and for every place where the built-in way gets stuck. The AI looks at what is on the page and chooses what to click or type.
// It never gets the browser itself: every step comes through here, and code decides if that step is allowed.
import path from 'node:path';
import { FINAL, NEXT, APPLY, sendsIt } from './harness.js';
import { checkLink, neverOpen } from './safety.js';
import { needsPerson, isPersonal, norm, PERSONAL_SOURCE } from './rules.js';
import { standingAnswer, standingConsent } from './standing.js';
import { loadProfile } from './store.js';
import { SECRET, findSignIn } from './signin.js';
import { needsProof } from './facts.js';
import { documentFor } from './tailor/documents.js';
import { tagPersonal } from './scan.js';
import { learnHow, learnNext, learnRoute } from './learn.js';

const re = (s) => new RegExp(s, 'i');
const flat = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
// Any hint, in a few languages, that this sends something.
const SENDS = /\b(submit|send|finish|finali[sz]e|complete|done|confirm|sign)\b|absenden|abschicken|\bsenden\b|einreichen|envoyer|soumettre|valider|\benviar\b|finalizar|\binvia\b|verzenden|versturen|indienen|提出|送信|提交|제출/i;
const APPLIES = /\bappl(y|ication)\b|bewerben|postuler|postular|solicitar|candidat|inscribir|solliciteer|応募|申请|지원/i;
// Nothing on the way to a form needs these, or they act in the person's name.
const NEVER = /\b(withdraw|delete|deactivate|unsubscribe|subscribe|log ?out|sign ?out|purchase|buy|checkout|pay|donate|refer|invite|report)\b|job alert|\b(easy|quick|one.click|1.click)[ -]?apply\b|\b(with|via|using) (linked ?in|google|indeed|facebook|apple|microsoft|github|seek|xing)\b|accept (all|cookies)|allow all/i;
// Once answers are in the form, a button is only pressed if its name says it does something harmless.
const HARMLESS = /^([+\u2295] ?)?(add|remove|edit|upload|attach|browse|select|choose|pick|search|find|open|close|clear|show|hide|view|expand|collapse|change|replace|back|previous|cancel|dismiss|enter|write)\b|^[<>\u2039\u203a\u2190\u2192x\u00d7+\u2212-]$/i;
// "Submit your application?" followed by Yes and No: here Yes is the Submit button.
const ASKS_TO_SEND = /\b(submit|send)(ting)?\b|\b(your|the|this|my) application\b|\bready to apply\b|\bare you sure\b/i;
const no = (why, ask) => ({ done: false, why, ...(ask ? { ask_user: true } : {}) });

const picks = (t) => ['tick', 'choice'].includes(t.kind) || t.popup;
// Chips a site made by itself: several of a kind, right under a short question. A row of buttons such as "Back" and "Go" is not that.
export const isChip = (t) => t.kind === 'button' && !t.opens && !t.submits && t.peers.length > 1 && t.about.length > 2 && (t.about.length < 100 || /[?:*]$/.test(t.about))
  && !t.peers.some((p) => SENDS.test(p) || APPLIES.test(p) || re(NEXT).test(p) || /^(back|previous|cancel|save|reset|clear|go|start|close)\b/i.test(p));
const looksFilled = (s) => s.kind === 'form' && (s.fields.length > 3 || s.fields.some((f) => /^(file|long_text)$/.test(f.type)));

// May this be clicked? Returns the reason if not. "final" is what the page itself says about the button.
export function mayClick(t, { started, form, final }) {
  if (NEVER.test(t.name)) return 'that is not needed to apply, or it does something in the user\'s name';
  const last = 'that may send the application. Only the submit tool or the user does that. If this is the last page, call next_page';
  if (t.kind === 'link') {
    if (started) return 'that link leaves the form, and what was filled in could be lost';
    const ok = checkLink(t.link);
    if (!ok.url) return ok.why;
    return neverOpen(t.link) ? 'OpenSubmit does not use that site' : null;
  }
  if (final) return last;
  if (re(NEXT).test(t.name)) return null;
  if (picks(t) && !t.submits) return /^(submit|send|apply)\b/i.test(t.name) ? last : null; // a menu can hold the Submit button too
  if (ASKS_TO_SEND.test(t.about) && (started || form) && !HARMLESS.test(t.name)) return last;
  if (SENDS.test(t.name)) return last;
  if (APPLIES.test(t.name) && (started || t.boxes || form)) return last;
  if (t.submits && t.boxes && !(t.boxes === 1 && !started && /^(search|find|go)\b/i.test(t.name))) return last;
  if ((!started && !form) || t.opens || isChip(t)) return null; // a form can hold answers from an earlier visit
  if (HARMLESS.test(t.name)) return null;
  return 'it is not clear what that button does, and answers are already filled in. Ask the user to press it if it is needed';
}

// What a click or a typed answer is about, for the rules on questions only the person may answer.
function questionOf(h, t, fields) {
  const f = t.question && fields.find((x) => x.id === t.question);
  if (f) return { ...f, options: f.options || (t.popup ? t.peers : undefined) };
  const from = t.popup && h.opened ? h.opened : t;
  const label = flat(t.kind === 'tick' && t.peers.length < 2 ? t.name : t.kind === 'box' || t.kind === 'list' ? t.name : t.popup && h.opened ? h.opened.about || h.opened.name : t.about);
  return { id: label, label, section: from.section, about: t.about, type: t.kind === 'box' ? 'text' : t.kind === 'tick' && t.peers.length < 2 ? 'checkbox' : 'choice', ...(t.kind === 'box' ? {} : { options: t.options || t.peers }) };
}
const answers = (t) => picks(t) || isChip(t) || t.kind === 'box' || t.kind === 'list';

// Some companies show the form inside their page, from another address. Then go to that address.
async function intoFrame(h) {
  if (h.started) return false;
  for (const fr of h.page.frames()) {
    if (fr === h.page.mainFrame() || !/^https?:/.test(fr.url()) || /captcha|turnstile/i.test(fr.url()) || !checkLink(fr.url()).url || neverOpen(fr.url())) continue;
    const found = await Promise.race([
      (async () => { const b = await (await fr.frameElement()).boundingBox(); return b?.width > 200 && b.height > 100 && fr.evaluate(() => document.querySelectorAll('input:not([type="hidden"]), textarea, select').length >= 2); })().catch(() => false),
      new Promise((r) => { setTimeout(r, 1500, false); })]);
    if (!found) continue;
    await h.page.goto(fr.url(), { waitUntil: 'domcontentloaded' });
    return true;
  }
  return false;
}

const things = (h, was) => h.scan({ things: true, was });
const LIMIT = 150;

// What the AI sees: a numbered list. Answers to personal questions are never in it.
export async function look(h) {
  await h.browser();
  let s = await things(h);
  if (['unknown', 'job'].includes(s.kind) && await intoFrame(h)) {
    s = await h.settle(); const bad = await h.wrongPlace(); if (bad) return bad;
    s = await things(h);
  }
  if (!s.things || ['login', 'captcha'].includes(s.kind)) return h.view(s);
  h.seen = { token: h.token, list: s.things };
  return show(h, s);
}
// Read off the page by its words, which can be wrong. The AI sees the page too, so it can tell.
const STOPS = { closed: 'the job seems to be closed', already_applied: 'the user seems to have applied already. If so, stop', submitted: 'the application seems to be sent. If so, stop' };
async function show(h, s) {
  let list = s.things;
  if (h.started) list = list.filter((t) => t.kind !== 'link' && !t.menu);
  else if (list.length > LIMIT) list = [...list].sort((a, b) => (APPLIES.test(b.name) - APPLIES.test(a.name)) || (a.menu - b.menu)).slice(0, LIMIT).sort((a, b) => a.n - b.n);
  const hide = (text) => [...h.secret].reduce((t, v) => t.replaceAll(v, '[answered]'), text);
  const v = h.view(s);
  const title = { form: 'This is a form. Use autofill and fill_answers first: they check every box. Use page_action only for what they can\'t do.' }[s.kind];
  return {
    state: s.kind, ...(STOPS[s.kind] ? { page_says: STOPS[s.kind] } : {}), job: h.job, on: new URL(s.url).host, page: s.step || s.heading || undefined,
    message: title || (['job', 'unknown'].includes(s.kind) ? 'Click towards the application form with page_action, one step at a time.' : v.message),
    things: list.slice(0, LIMIT).map((t) => {
      const q = answers(t) ? questionOf(h, t, s.fields) : null;
      const priv = q && isPersonal(q);
      return {
        n: t.n, kind: t.kind, name: hide(t.name),
        ...(q && t.about && t.about !== t.name && !t.question ? { about: hide(t.about) } : {}), ...(t.question ? { question: t.question } : t.beside ? { beside: t.beside } : {}),
        ...(t.value ? { value: priv ? '[answered]' : hide(t.value.slice(0, 80)) } : {}), ...(t.on && !priv ? { on: true } : {}),
        ...(t.options && !priv ? { options: t.options.slice(0, 40) } : {}), ...(t.required ? { required: true } : {}),
        ...(t.kind === 'link' && new URL(t.link).host !== new URL(s.url).host ? { leads_to: new URL(t.link).host } : {}),
        ...(q && needsPerson(q) ? { ask_user: true } : {}),
      };
    }),
    ...(list.length < s.things.length || list.length > LIMIT ? { not_shown: s.things.length - Math.min(list.length, LIMIT) } : {}),
    ...(s.errors.length ? { errors_on_page: s.errors } : {}),
  };
}

// Some sites have no upload box on the page, only a button that opens the computer's own file window. Only the resume goes in.
const UPLOADS = /\b(upload|attach|browse|choose|select|add|drop|import)\b|resume|r\u00e9sum\u00e9|\bcv\b|lebenslauf|curr[i\u00ed]culum/i;
async function upload(h, t, at, text) {
  if (!/^resume$/i.test(flat(text))) return no('only the resume can go in here. Send the word resume as text if this is where it belongs');
  if (t.submits || NEVER.test(t.name) || SENDS.test(t.name)) return no('that button does more than add a file');
  // Two "Upload" buttons next to each other share their first words, so look at the ones just before this one.
  const above = await at.evaluate((el) => { for (let p = el, i = 0; p && i < 5; p = p.parentElement, i++) for (let k = p.previousElementSibling; k; k = k.previousElementSibling) if (k.innerText?.trim()) return k.innerText.trim().slice(0, 200); return ''; });
  if (/\bletter\b|transcript|photo|certificate|portfolio/i.test(`${t.name} ${t.question} ${t.beside || ''} ${above || t.about}`)) return no('that is for another file. Ask the user to add it in the Chrome window', true);
  const doc = documentFor(h, { type: 'file', label: 'Resume', section: '' });
  if (doc && !doc.value) return no(doc.why);
  const file = doc?.value || loadProfile()?.resume;
  if (!file) return no('there is no resume in the profile', true);
  h.started = true;
  let how = null;
  await h.safely(async () => {
    if (t.kind === 'file') { await at.setInputFiles(file); how = 'box'; } else {
      const asked = h.page.waitForEvent('filechooser', { timeout: 5000 }).catch(() => null);
      await at.click({ timeout: 5000 });
      const f = await asked;
      if (f) { await f.setFiles(file); how = 'window'; }
    }
    await h.page.waitForTimeout(1500);
  });
  if (!how) return { ...no('no file window opened, so nothing was uploaded'), now: await look(h) };
  const name = path.basename(file); const seen = () => h.page.evaluate((n) => document.body.innerText.toLowerCase().includes(n) || [...document.querySelectorAll('input[type="file"]')].some((i) => i.files?.[0]?.name.toLowerCase() === n), name.toLowerCase());
  let sure = false;
  for (let i = 0; i < 20 && !(sure = await seen().catch(() => false)); i++) await h.page.waitForTimeout(400);
  const id = t.question || t.about || t.name;
  h.byHand[id] = { id, label: id, section: t.section, type: 'file', value: name, by: doc?.by || 'your profile', sure };
  if (sure && t.question) delete h.trouble[t.question];
  h.log?.event('uploaded', name);
  return { done: true, ...(sure ? {} : { check: 'the page does not show the file name, so the user has to check it' }), now: await look(h) };
}

// What the page looks like right now, for an AI that can read pictures. Never of a sign-in page.
export async function photo(h, n) {
  try {
    if (await findSignIn(h.page)) return null;
    if (n) await h.page.locator(`[data-opensubmit-thing="${h.token}-${n}"]`).first().scrollIntoViewIfNeeded({ timeout: 2000 });
    const mask = [];
    for (const fr of h.page.frames()) { await fr.evaluate(tagPersonal, { source: `${PERSONAL_SOURCE}|${SECRET.source}`, values: [...h.secret] }); mask.push(fr.locator('[data-opensubmit-private]')); }
    return (await h.page.screenshot({ type: 'jpeg', quality: 60, scale: 'css', mask, maskColor: '#000000' })).toString('base64');
  } catch { return null; }
}

// One step: click something, or put text in a box. Everything is looked at again first, because pages change.
export async function act(h, { n, text, user_said = false }) {
  await h.browser();
  const old = h.seen?.list.find((t) => t.n === n);
  if (!old) return no('there is nothing with that number. Call look_at_page');
  const s = await things(h, `${h.seen.token}-${n}`);
  if (!s.things || ['login', 'captcha'].includes(s.kind)) return { ...no('the page needs the user'), ...h.view(s) };
  const t = s.things.find((x) => x.was);
  // A suggestion that showed up while typing belongs to the box that was typed in.
  if (t && h.fresh?.names.has(t.name) && !t.submits && !t.link && !ASKS_TO_SEND.test(t.about) && !SENDS.test(t.name) && !APPLIES.test(t.name)) { t.popup = true; t.kind = old.kind; t.question = ''; h.opened = h.fresh.box; }
  h.seen = { token: h.token, list: s.things };
  if (!t || t.name !== old.name || t.about !== old.about || t.kind !== old.kind) return { ...no('the page changed, so nothing was done. Here it is now'), now: await show(h, s) };
  const at = h.page.locator(`[data-opensubmit-thing="${h.token}-${t.n}"]`).first();
  const q = answers(t) ? questionOf(h, t, s.fields) : null;
  const typing = t.kind === 'box' || t.kind === 'list';
  let target = t; let by = user_said ? 'you' : 'your AI'; let value = typing ? flat(text) : t.name;

  if (t.kind === 'file' || (/^resume$/i.test(flat(text)) && t.kind === 'button' && UPLOADS.test(`${t.name} ${t.about}`))) return upload(h, t, at, text);
  if (typing && !value) return no('send the text to put in this box');
  if (!typing && text !== undefined && text !== '') return no('that is not a box you can type in. Leave text out to click it');
  if (typing && (SECRET.test(t.name) || SECRET.test(t.about))) return no('passwords and codes are for the user, in the Chrome window', true);
  if (!typing) {
    const final = t.kind !== 'link' && await at.evaluate(sendsIt, { final: FINAL.source, next: re(NEXT).test(t.name) });
    const why = mayClick(t, { started: h.started, form: looksFilled(s), final });
    if (why) return no(why);
  }
  // The same rules as everywhere else: sensitive questions take the person's own answer, from setup or from now.
  if (q && !t.opens && !user_said && (needsPerson(q) || (q.options && h.forPerson(q, q.options)))) {
    if (q.type === 'checkbox') {
      if (!standingConsent(q)) return no('only the user can agree to this. Show them the words and ask, then send it again with user_said', true);
      h.log?.event('agreed to', [q.label, q.about].filter(Boolean).join('\n'));
    } else {
      const saved = standingAnswer(q);
      if (saved === undefined) return no('only the user can answer this. Ask them, then send it again with user_said', true);
      value = saved;
      if (!typing) {
        const same = s.things.filter((x) => x.name === saved && x.kind === t.kind && x.about === t.about && x.popup === t.popup);
        if (same.length !== 1) return no('only the user can answer this. Ask them, then send it again with user_said', true);
        [target] = same;
      }
    }
    by = 'you, saved during setup';
  }
  // Contact details, jobs and schools are copied from the profile, never made up.
  if (typing && !user_said && by === 'your AI' && /name\b|\b(e-?mail|phone|mobile|address|city|zip|postal|employer|company|school|university)\b/i.test(t.name) && !/how did you hear|why|describe/i.test(t.name)
    && !norm(JSON.stringify(loadProfile() || {})).includes(norm(value))) return no('that is not in the saved profile, so only the user can give it. Ask them, then send it again with user_said', true);

  if (q && !t.opens && !user_said && by === 'your AI' && needsProof(`${q.label} ${q.about || ''}`, value)) return no('neither the profile nor the user has mentioned this license or certificate. Ask the user, or call ask_later if they are not here', true);

  const spot = h.page.locator(`[data-opensubmit-thing="${h.token}-${target.n}"]`).first();
  const url = h.page.url(); const host = new URL(url).host; const broken = q && h.trouble[t.popup ? h.opened?.id : q.id];
  h.fresh = null;
  if (typing) {
    h.started ||= s.kind === 'form' || !/^(search|find|filter|keyword|what|where|location)\b/i.test(t.name);
    const failed = await h.safely(async () => {
      if (t.kind === 'list') {
        const hit = t.options.filter((o) => norm(o) === norm(value));
        if (hit.length !== 1) return no('not one of the options');
        value = hit[0];
        await spot.selectOption({ index: t.options.indexOf(value) }); return null;
      }
      // Typed key by key, so lists that suggest things while you type notice it. Never Enter: that can send the form.
      await spot.fill('', { timeout: 5000 }); await spot.pressSequentially(value, { delay: 15 }); return null;
    });
    if (failed) return failed;
    await h.page.waitForTimeout(500);
  } else if (re(NEXT).test(t.name) && !picks(t) && !isChip(t)) return onwards(h, s, spot, t);
  else {
    // While answers are going in, nothing may send the form, whatever the page does with this click.
    const click = () => h.clickOn(spot);
    if (h.started || q) await h.safely(async () => { await click(); await h.page.waitForTimeout(400); }); else await click();
    if (q && !t.opens) h.started = true;
    await h.page.waitForTimeout(h.started ? 100 : 700);
  }
  h.log?.event(typing ? 'typed in' : 'clicked', q && isPersonal(q) ? `${q.label || 'a personal question'} [personal]` : flat(q && !t.opens ? `${q.label}: ${target.name}` : target.name).slice(0, 200));

  // The way to the form, for next time. Typing on the way there makes it a search, which won't repeat.
  if (!h.started && !typing && h.trail) h.trail.push({ host, kind: target.kind, name: target.name }); else if (typing && !h.started) h.trail = null;

  // Somewhere new: the tested way takes over again if it can, for example when a company page led to Workday.
  if (h.popup && !h.started) await h.follow();
  if (h.page.url() !== url && !h.started) {
    let bad = await h.wrongPlace(); if (bad) return bad;
    let now = await h.settle();
    bad = await h.wrongPlace(); if (bad) return bad;
    now = await h.reach(now);
    bad = await h.wrongPlace(); if (bad) return bad;
    if (now.kind === 'form') { learnRoute(h); return { done: true, ...h.view(now) }; }
    return { done: true, now: await look(h) };
  }
  if (t.opens) h.opened = { name: q?.label || t.name, about: s.fields.find((f) => f.id === t.question)?.label || t.about, section: t.section, id: t.question, n: t.n };
  let after = await things(h, `${h.token}-${target.n}`);
  // Suggestions often take a moment to arrive.
  const start = norm(value).split(' ')[0]; const before = new Set(s.things.map((x) => x.name));
  const suggested = () => after.things.filter((x) => x.kind !== 'box' && !before.has(x.name) && start && norm(x.name).includes(start)).map((x) => x.name);
  for (let i = 0; typing && t.kind === 'box' && i < 5 && after.things && !suggested().length; i++) {
    const me = after.things.find((x) => x.was); if (!me) break;
    await h.page.waitForTimeout(400); after = await things(h, `${h.token}-${me.n}`);
  }
  if (!after.things) return h.view(after);
  const it = after.things.find((x) => x.was);
  h.seen = { token: h.token, list: after.things };
  if (after.kind === 'form' && !q) learnRoute(h);
  if (q && !t.opens) {
    record(h, q, target, value, by, after, it, typing);
    const id = t.popup ? h.opened?.id || h.opened?.about : q.id;
    if (typing) {
      h.fresh = { box: { name: q.label, about: q.label, section: q.section, id: t.question, typed: true, broken: Boolean(broken) }, names: new Set(suggested()) };
    } else if (t.popup && id && (h.byHand[q.label]?.sure || ((broken || h.opened.broken) && h.opened.id && !h.trouble[h.opened.id]))) learnHow(host, id, h.opened.typed ? 'type' : 'open');
    else if (!t.popup && isChip(t) && h.byHand[q.label]?.sure) learnHow(host, q.label, 'chips');
    if (t.popup) h.opened = null;
  }
  return { done: true, ...(after.kind === 'login' || after.kind === 'captcha' ? h.view(after) : { now: await show(h, after) }) };
}

// Writes down what was answered, and whether the page can be seen to say it.
function record(h, q, t, value, by, after, it, typing) {
  if (isPersonal(q) && value.length > 3) h.secret.add(value);
  const f = after.fields.find((x) => x.id === (q.id || h.opened?.id) || (t.popup && h.opened?.id && x.id === h.opened.id));
  if (f) {
    const said = f.type === 'checkbox' ? f.value === 'yes' : f.value.split('; ').some((v) => norm(v) === norm(value));
    h.who[f.id] = by;
    if (said) { delete h.trouble[f.id]; h.wanted[f.id] = { value: f.type === 'checkbox' ? 'yes' : f.value, type: f.type, picked: /^(text|long_text|checkbox)$/.test(f.type) ? undefined : f.type === 'choices' ? f.value.split('; ') : f.value }; } else if (typing || t.popup) h.trouble[f.id] = 'does not match';
    return;
  }
  const id = q.label || t.name;
  // For a list the site drew itself, the box that opened it should now show the choice.
  const sure = typing ? flat(it?.value) === value : Boolean(it?.on) || (t.popup && after.things.some((x) => x.opens && norm(x.name).includes(norm(value)) && (x.about === h.opened?.about || !h.opened?.about)));
  h.byHand[id] = { id, label: q.label, section: q.section, type: q.type, value, by, sure };
}

// A Next button with a name or shape that next_page doesn't know. The page is saved first, the same way.
async function onwards(h, s, spot, t) {
  h.keep(s); h.started = true; h.wanted = {}; h.byHand = {};
  await spot.click({ timeout: 5000 });
  const n = await h.settle(s);
  h.log?.event('went to the next page');
  if (n.kind === 'review') { h.log?.status('ready'); await h.shot('before-submit.png'); h.watch(); }
  if (n.step === s.step && n.url === s.url && n.errors.length) return { done: true, ...h.view(n), message: 'The site did not accept this page. Fix these first.' };
  if (t.plain && (n.step !== s.step || n.url !== s.url || JSON.stringify(n.fields.map((f) => f.id)) !== JSON.stringify(s.fields.map((f) => f.id)))) learnNext(new URL(s.url).host, t.name);
  return { done: true, ...h.view(n) };
}
