// Runs INSIDE the web page. Turns a job form into a short list of questions.
// Must stay self-contained: Playwright serialises this function and sends it to the page.
// arg.mark = id of a field (or button) to tag with data-opensubmit so the filler can grab it.
export function scanPage(arg = {}) {
  const clean = (s) => (s || '').replace(/\s+/g, ' ').replace(/\s*[*✱]\s*$/, '').trim();
  const box = (el) => el.getBoundingClientRect();
  const shown = (el) => {
    if (!el) return false;
    const r = box(el);
    const s = getComputedStyle(el);
    // Tiny boxes are left alone: a person cannot see them, so they are not a question for a person.
    return r.width > 4 && r.height > 4 && s.visibility !== 'hidden' && s.display !== 'none';
  };
  // Boxes a person cannot see are bait for robots: see-through, off the page, or hidden from screen readers.
  const trap = (el) => {
    const r = box(el);
    if (r.right + scrollX <= 0 || r.bottom + scrollY <= 0 || el.closest('[aria-hidden="true"]')) return true;
    if (el.getAttribute('role') === 'combobox') return false; // some list boxes fade their typing area out once something is chosen
    let o = 1;
    for (let p = el; p; p = p.parentElement) o *= Number(getComputedStyle(p).opacity);
    return o < 0.1;
  };
  const byIds = (ids) => clean((ids || '').split(/\s+/).map((i) => document.getElementById(i)?.innerText || '').join(' '));
  const formField = (el) => el.closest('[data-automation-id^="formField"], fieldset, .field, .form-field');
  const labelEl = (el) => (el.labels && el.labels[0]) || null;

  const labelOf = (el) => {
    if (el.dataset.osLabel) return el.dataset.osLabel; // left by sites/index.js
    const l = labelEl(el);
    if (l && clean(l.innerText)) return l.innerText;
    const by = byIds(el.getAttribute('aria-labelledby'));
    if (by) return by;
    const wrap = formField(el);
    if (wrap) {
      const h = wrap.querySelector('legend, label, [data-automation-id="richText"]');
      if (h && clean(h.innerText)) return h.innerText;
    }
    return el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.name || '';
  };
  const groupLabel = (g) => {
    if (g.dataset.osLabel) return g.dataset.osLabel;
    const lg = g.querySelector(':scope > legend, :scope > label, legend');
    return (lg && lg.innerText) || byIds(g.getAttribute('aria-labelledby')) || g.getAttribute('aria-label') || '';
  };
  const sectionOf = (el) => {
    if (el.dataset.osSection) return el.dataset.osSection;
    for (let p = el.parentElement; p; p = p.parentElement) {
      if (p.getAttribute('role') !== 'group') continue;
      // On real Workday the heading sits a few boxes deep, and is only tied to its group by id.
      const by = document.getElementById(p.getAttribute('aria-labelledby') || '');
      const h = by?.matches('h2, h3, h4, h5, h6') ? by : p.querySelector(':scope > h2, :scope > h3, :scope > h4, :scope > h5');
      const name = byIds(p.getAttribute('aria-labelledby')) || (h && h.innerText) || '';
      if (h && clean(name)) return clean(name);
    }
    return '';
  };
  const isRequired = (el, raw) =>
    el.required || Boolean(el.dataset.osRequired) || Boolean(el.closest('[data-os-group]')?.dataset.osRequired) || el.getAttribute('aria-required') === 'true' || /[*✱]\s*$/.test((raw || '').trim()) ||
    /\brequired\b/i.test(el.getAttribute('aria-label') || '');

  const fields = [];
  let code = false;
  const seen = new Set();
  const add = (el, type, rawLabel, extra = {}) => {
    const label = clean(rawLabel);
    if (!label) return;
    const section = sectionOf(el);
    let id = section && section !== label ? `${section} / ${label}` : label;
    let n = 2;
    const base = id;
    while (seen.has(id)) id = `${base} (${n++})`;
    seen.add(id);
    fields.push({ el, id, section, label, type, required: isRequired(el, rawLabel), value: '', ...extra });
  };

  // The smallest box around a search input that holds its chosen items but no other search input.
  const searchBox = (input) => {
    let b = input.parentElement;
    for (let p = b; p && p !== document.body; p = p.parentElement) {
      if (p.querySelectorAll('input[placeholder="Search"], input[role="combobox"], input[data-uxi-widget-type="selectinput"]').length > 1) break;
      b = p;
      if (p.matches('[data-automation-id^="formField"]')) break;
    }
    return b;
  };
  const chosen = (input) =>
    [...searchBox(input).querySelectorAll('[role="listbox"][aria-label="items selected"] [role="option"], [data-automation-id="selectedItem"]')]
      .map((o) => clean(o.innerText)).filter((v, i, a) => v && a.indexOf(v) === i);

  const doneGroups = new Set();
  const all = [...document.querySelectorAll('input, textarea, select, button[aria-haspopup="listbox"], [data-os-kind]')];
  for (const el of all) {
    const type = (el.type || '').toLowerCase();
    if (el.disabled || type === 'hidden' || type === 'submit' || type === 'button' && el.tagName === 'INPUT') continue;

    if (type === 'password') continue; // never listed, never filled
    if (el.dataset.osSkip) continue;
    if (el.autocomplete === 'one-time-code' || (type !== 'checkbox' && type !== 'radio' && /one.?time (pass)?code|verification code|security code|passcode|\botp\b/i.test(labelOf(el)))) { code ||= shown(el); continue; }
    if (el.dataset.osKind && type !== 'file') {
      const yesno = el.dataset.osKind === 'yesno';
      add(el, yesno ? 'choice' : el.dataset.osKind, labelOf(el), yesno ? { yesno, options: ['Yes', 'No'] } : {});
      const f = fields.at(-1);
      if (f) f.value = el.dataset.osValue || '';
      continue;
    }

    if (type === 'file') {
      add(el, 'file', clean(labelOf(el)).replace(/^(drop files here|select files?)$/i, '') || sectionOf(el) || 'Upload');
      const f = fields.at(-1);
      if (f && /[*✱]\s*$/.test(labelOf(el).trim())) f.required = true;
      const zone = el.closest('[role="group"]') || el.parentElement;
      if (f) f.value = 'osValue' in el.dataset ? el.dataset.osValue : (el.files && el.files[0]?.name) || (zone?.innerText.match(/[^\n/\\]+\.(pdf|docx?|txt|rtf)\b/i) || [''])[0];
      continue;
    }

    if (el.getAttribute('role') === 'spinbutton') {
      let g = el.closest('[data-automation-id^="formField"], fieldset, .field') || el.parentElement;
      while (g.parentElement && g.parentElement.querySelectorAll('[role="spinbutton"]').length === g.querySelectorAll('[role="spinbutton"]').length && !g.matches('[data-automation-id^="formField"], fieldset, .field')) g = g.parentElement;
      if (doneGroups.has(g) || !shown(g) || trap(g)) continue; // Workday's month and year boxes measure 0 by 0, so look at the box around them
      doneGroups.add(g);
      const parts = [...g.querySelectorAll('[role="spinbutton"]')];
      const names = parts.map((p) => p.getAttribute('aria-label') || '');
      const val = parts.map((p) => p.getAttribute('aria-valuetext') || p.getAttribute('aria-valuenow') || p.value || '');
      add(el, 'date', groupLabel(g) || labelOf(el), {
        format: names.map((x) => (/month/i.test(x) ? 'MM' : /day/i.test(x) ? 'DD' : 'YYYY')).join('/'),
      });
      const f = fields.at(-1);
      if (f) f.value = val.every((v) => /^\d+$/.test(v)) ? val.map((v, i) => (/year/i.test(names[i]) ? v : v.padStart(2, '0'))).join('/') : '';
      continue;
    }

    if (type === 'radio' || type === 'checkbox') {
      const visible = shown(el) || shown(labelEl(el)) || shown(el.parentElement);
      if (!visible) continue;
      const g = el.closest('[data-os-group], fieldset, [role="radiogroup"], [data-automation-id$="CheckboxGroup"]') || (type === 'radio' ? formField(el) : null);
      const peers = g
        ? [...g.querySelectorAll(`input[type="${type}"]`)]
        : type === 'radio' && el.name ? [...document.querySelectorAll('input[type="radio"]')].filter((r) => r.name === el.name) : [el];
      if (peers.length > 1 || type === 'radio') {
        const key = g || el.name;
        if (doneGroups.has(key)) continue;
        doneGroups.add(key);
        const opts = peers.map((p) => clean(labelOf(p)));
        const outer = g ? groupLabel(g) || (g.parentElement && formField(g.parentElement) && groupLabel(formField(g.parentElement))) : '';
        add(peers[0], type === 'radio' ? 'choice' : 'choices', outer || opts.join(' / '), { options: opts, peers });
        const f = fields.at(-1);
        if (f) f.value = peers.filter((p) => p.checked).map((p) => clean(labelOf(p))).join('; ');
      } else {
        add(el, 'checkbox', labelOf(el));
        const f = fields.at(-1);
        if (f) f.value = el.checked ? 'yes' : '';
      }
      continue;
    }

    // Workday shrinks the typing area of a search box to nothing once something is chosen, so look at the box around it.
    const picker = el.closest('[data-automation-id="multiSelectContainer"]');
    if (picker ? !shown(picker) || trap(picker) : !shown(el) || trap(el)) continue;

    if (el.tagName === 'SELECT') {
      add(el, 'select', labelOf(el), { options: [...el.options].filter((o, i) => i || o.value !== '').map((o) => clean(o.text)).filter((t) => t && !/^(select|choose)( one)?\b/i.test(t)) });
      const f = fields.at(-1);
      const t = clean(el.selectedOptions[0]?.text);
      // A first choice with nothing behind it is a prompt ("Click here"), not an answer.
      if (f) f.value = (el.selectedIndex === 0 && el.value === '') || /^(select|choose)( one)?\b/i.test(t) ? '' : t;
      continue;
    }
    if (el.tagName === 'BUTTON') {
      add(el, 'dropdown', labelOf(el));
      const f = fields.at(-1);
      const t = clean(el.innerText);
      if (f) { f.value = /^select one/i.test(t) ? '' : t; f.required = f.required || /\*/.test(formField(el)?.innerText.split('\n').slice(0, 2).join(' ') || ''); }
      continue;
    }
    if (picker || el.placeholder === 'Search' || el.getAttribute('role') === 'combobox' || el.getAttribute('aria-autocomplete') === 'list') {
      add(el, 'search', labelOf(el));
      const f = fields.at(-1);
      if (f) f.value = chosen(el).join('; ') || (picker || el.placeholder === 'Search' ? '' : el.value);
      continue;
    }
    add(el, el.tagName === 'TEXTAREA' ? 'long_text' : 'text', labelOf(el));
    const f = fields.at(-1);
    if (f) f.value = el.value;
  }

  const buttons = [...document.querySelectorAll('button, a[role="button"], input[type="submit"], a')].filter(shown)
    .map((el) => ({ el, text: clean(el.innerText || el.value), section: sectionOf(el) })).filter((b) => b.text && b.text.length < 60);
  const has = (re) => buttons.some((b) => re.test(b.text));

  const body = document.body.innerText;
  const step = clean((document.querySelector('[data-automation-id="progressBarActiveStep"]') || document.querySelector('[aria-current="step"]'))?.innerText).replace(/^current step \d+ of \d+ ?/i, '');
  const captcha = [...document.querySelectorAll('iframe')].some((f) => /recaptcha|hcaptcha|turnstile|captcha/i.test(f.src || f.title) && !/size=invisible/i.test(f.src) && !f.closest('.grecaptcha-badge') && getComputedStyle(f).visibility !== 'hidden' && box(f).height > 40 && box(f).width > 40);
  let kind = 'unknown';
  if (document.documentElement.dataset.osClosed) kind = 'closed';
  else if (/page you are looking for doesn.t exist|no longer accepting|job is no longer|position has been filled/i.test(body)) kind = 'closed';
  else if (/you(.ve| have)? (already|previously) applied|already (applied|submitted an application) (to|for) this/i.test(body)) kind = 'already_applied';
  else if (/application (was |has been )?(submitted|received)|thank(s| you) for (applying|your application)/i.test(body) && !fields.length) kind = 'submitted';
  else if (captcha) kind = 'captcha';
  else if ([...document.querySelectorAll('input[type="password"]')].some(shown) || code) kind = 'login';
  else if (!fields.length && has(/^(sign in|log in|continue|sign up) with (email|google|apple|linkedin)/i) || /verify your (account|email)|verification email/i.test(body) && !fields.length) kind = 'login';
  else if (/^review$/i.test(step)) kind = 'review';
  else if (has(/^apply manually$/i)) kind = 'apply_choice';
  else if (fields.some((f) => f.type !== 'search' || f.required)) kind = 'form';
  else if (has(/^(apply|apply now|apply for this job)$/i)) kind = 'job';

  const errors = [...document.querySelectorAll('[data-automation-id="errorMessage"], [data-automation-id="inputAlert"], [role="alert"], .error, [data-os-error]')]
    .filter(shown).map((e) => clean(e.innerText)).filter((t) => t && /error|required|invalid|must|enter|select/i.test(t) && !/page is loaded/i.test(t));

  // Parts of the page may still be on their way, such as the phone boxes on a real Workday page.
  const loading = [...document.querySelectorAll('[data-automation-id*="loading" i], [aria-busy="true"], [role="progressbar"], [role="status"], span, div')]
    .some((e) => !e.children.length && /^loading(\.{3}|…)?$/i.test((e.innerText || '').trim()) && box(e).height > 0);
  document.querySelectorAll('[data-opensubmit]').forEach((e) => e.removeAttribute('data-opensubmit'));
  const tag = (el, name) => el.setAttribute('data-opensubmit', `${arg.token || 0}-${name}`); // new token each time, so a copied box is never mistaken for the real one
  if (arg.mark !== undefined) {
    const f = fields.find((x) => x.id === arg.mark);
    if (!f) return null;
    if (f.peers) f.peers.forEach((p, i) => tag(p, `opt-${i}`));
    tag(f.el, f.peers ? 'opt-0' : 'field');
    if (f.type === 'search') { // the little x on the last chosen item, and the box itself in case the typing area is too small to click
      const b = searchBox(f.el);
      const x = [...b.querySelectorAll('[data-automation-id="DELETE_charm"]')].at(-1);
      if (x) tag(x, 'remove');
      tag(f.el.closest('[data-automation-id="multiselectInputContainer"], [data-automation-id="multiSelectContainer"]') || b, 'box');
    }
    if (f.type === 'date') {
      let g = f.el.parentElement;
      while (g && g.querySelectorAll('[role="spinbutton"]').length < f.format.split('/').length) g = g.parentElement;
      [...g.querySelectorAll('[role="spinbutton"]')].forEach((p, i) => tag(p, `part-${i}`));
    }
  }
  if (arg.markButton) {
    const re = new RegExp(arg.markButton.text, 'i');
    const b = buttons.find((x) => re.test(x.text) && (!arg.markButton.section || x.section === arg.markButton.section));
    if (!b) return null;
    tag(b.el, 'button');
  }
  return {
    loading, url: location.href, title: clean(document.title), step, kind,
    heading: clean(document.querySelector('[data-automation-id="jobTitleHeading"], [data-automation-id="jobPostingHeader"], h1, h2')?.innerText),
    fields: fields.map(({ el, peers, ...f }) => f),
    buttons: buttons.map(({ text, section }) => ({ text, section })),
    errors: [...new Set(errors)].slice(0, 10),
  };
}

// Any open dropdown list on the page (the "items selected" chips are not a dropdown).
export function openLists() {
  return [...document.querySelectorAll('[role="listbox"]')]
    .filter((l) => l.getAttribute('aria-label') !== 'items selected' && l.getBoundingClientRect().height > 20 && getComputedStyle(l).visibility !== 'hidden').length;
}

// Text of every option in the open list.
export function openOptions() {
  const out = [];
  for (const l of document.querySelectorAll('[role="listbox"]')) {
    if (l.getAttribute('aria-label') === 'items selected' || l.getBoundingClientRect().height <= 20) continue;
    l.querySelectorAll('[role="option"]').forEach((o) => {
      const t = o.innerText.replace(/\s+/g, ' ').trim();
      o.setAttribute('data-opensubmit-option', String(out.length));
      out.push(t);
    });
  }
  return out;
}

// An empty spot to click so lists close without hitting anything.
export function emptySpot() {
  for (let y = 20; y < innerHeight - 90; y += 14) {
    for (let x = innerWidth - 30; x > 30; x -= 40) {
      const el = document.elementFromPoint(x, y);
      if (el && !el.closest('a, button, input, textarea, select, label, [role="listbox"], [role="option"], iframe')) return { x, y };
    }
  }
  return { x: 5, y: 5 };
}

// Finds everything on the page that shows an answer about gender, race, disability and so on,
// and tags it so the picture is taken with those parts blacked out. When unsure it covers more, not less.
export function tagPersonal({ source, values }) {
  const re = new RegExp(source, 'i');
  const known = new Set(values);
  const flat = (s) => (s || '').replace(/\s+/g, ' ').trim();
  const cover = (el) => {
    while (el.parentElement && el.parentElement !== document.body && el.getBoundingClientRect().height < 1) el = el.parentElement;
    el.setAttribute('data-opensubmit-private', '1');
  };
  document.querySelectorAll('[data-opensubmit-private]').forEach((e) => e.removeAttribute('data-opensubmit-private'));
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) {
    const text = flat(walk.currentNode.nodeValue);
    const el = walk.currentNode.parentElement;
    if (!text || !el || el.closest('script, style, noscript, template')) continue;
    if (known.has(text)) cover(el);
    if (!re.test(text)) continue;
    const field = el.closest('[data-automation-id^="formField"], fieldset, .field, .form-field, .select, .application-question, .ashby-application-form-field-entry, [data-os-group], tr, li');
    if (field) { cover(field); continue; }
    if (text.length > 300) continue; // a long legal paragraph is not an answer
    let p = el;
    const only = flat(el.innerText).replace(/\s*\*$/, '');
    while (p.parentElement && p !== document.body && flat(p.innerText).replace(/\s*\*$/, '') === only && !p.querySelector('input, select, textarea, button')) p = p.parentElement;
    cover(p);
  }
}

// Says no to a cookie banner, because it can sit on top of the form. Never says yes for the person.
export function declineCookies() {
  for (const b of document.querySelectorAll('button, a[role="button"]')) {
    if (!/^(deny|deny all|deny cookies|decline|decline all|reject|reject all|reject all cookies|decline cookies|only necessary|necessary only|use necessary cookies only)$/i.test(b.innerText.trim()) || b.getBoundingClientRect().height < 5) continue;
    for (let p = b.parentElement; p && p !== document.body; p = p.parentElement) {
      if (p.innerText.length > 3000) break;
      if (/cookie/i.test(p.innerText)) { b.click(); return true; }
    }
  }
  return false;
}
