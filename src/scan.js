// Runs INSIDE the web page. Turns a job form into a short list of questions.
// Must stay self-contained: Playwright serialises this function and sends it to the page.
// arg.mark = id of a field (or button) to tag with data-opensubmit so the filler can grab it.
export function scanPage(arg = {}) {
  // Drops characters nobody can see, and shortens absurdly long text to its start and end. Same text in, same text out.
  const clean = (s, max = 500) => {
    const t = (s || '').replace(/(?![\t-\r])[\p{Cc}\p{Cf}\u034f\u115f\u1160\u3164\uffa0\ufe00-\ufe0f\u{e0000}-\u{e0fff}]/gu, '').replace(/\s+/g, ' ').replace(/\s*[*✱]\s*$/, '').trim();
    const c = [...t];
    return c.length <= max ? t : `${c.slice(0, max - 60).join('').trim()} ... ${c.slice(-50).join('').trim()}`;
  };
  // Long options that look the same once shortened still need different names.
  const cleanAll = (list) => {
    const used = new Set();
    return list.map((raw) => {
      const t = clean(raw, 200); let name = t;
      if (t !== clean(raw, Infinity)) for (let n = 2; used.has(name); n++) name = `${t} (${n})`;
      used.add(name);
      return name;
    });
  };
  const box = (el) => el.getBoundingClientRect();
  const shown = (el) => {
    if (!el) return false;
    const r = box(el);
    const s = getComputedStyle(el);
    // Tiny boxes are left alone: a person cannot see them, so they are not a question for a person.
    return r.width > 4 && r.height > 4 && s.visibility !== 'hidden' && s.display !== 'none';
  };
  // Can a person see this spot, scrolling if they have to? "spot" is a box on the page and "from" the first element that could cut it off.
  const inSight = (el, spot, from, min) => {
    let { left, right, top, bottom } = spot;
    if (right - left < min || bottom - top < min || getComputedStyle(el).visibility !== 'visible') return false;
    let opacity = 1;
    for (let p = el; p; p = p.parentElement) {
      const s = getComputedStyle(p);
      opacity *= Number(s.opacity);
      if (opacity < 0.1 || clippedAway(p, s)) return false;
    }
    let pos = from === el ? 'static' : getComputedStyle(el).position;
    for (let p = from; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
      const s = getComputedStyle(p);
      if (pos === 'fixed' || (pos === 'absolute' && s.position === 'static' && s.transform === 'none')) continue; // not inside p's edges
      pos = s.position;
      if (s.display === 'inline' || s.display === 'contents') continue;
      const b = box(p);
      if (s.overflowX !== 'visible') {
        if (right - b.left + p.scrollLeft <= 0 && s.direction !== 'rtl') return false;
        if (/auto|scroll/.test(s.overflowX)) { left = b.left; right = b.right; } else { left = Math.max(left, b.left); right = Math.min(right, b.right); }
        if (right - left < min) return false;
      }
      if (s.overflowY !== 'visible') {
        if (bottom - b.top + p.scrollTop <= 0) return false;
        // Pages stop scrolling while a pop-up is open. What is further down is still there.
        if (/auto|scroll/.test(s.overflowY) || (b.height > 40 && behindPopup(p))) { top = b.top; bottom = b.bottom; } else { top = Math.max(top, b.top); bottom = Math.min(bottom, b.bottom); }
        if (bottom - top < min) return false;
      }
    }
    return right + scrollX > 0 && bottom + scrollY > 0 && left + scrollX < innerWidth + 1000;
  };
  const clippedAway = (el, s) => {
    if (/absolute|fixed/.test(s.position) && s.clip !== 'auto') {
      const [t, r, b, l] = s.clip.slice(5).split(/[ ,]+/).map(parseFloat);
      if (b - t <= 4 || r - l <= 4) return true;
    }
    if (/^(circle|ellipse)\(0(px|%)?[ )]/.test(s.clipPath) || /^polygon\([^1-9]*\)$/.test(s.clipPath)) return true;
    if (!s.clipPath.startsWith('inset(')) return false;
    const [t, r = t, b = t, l = r] = s.clipPath.slice(6, -1).split(' round ')[0].split(' ');
    const px = (v, size) => (v.endsWith('%') ? parseFloat(v) * size / 100 : parseFloat(v));
    const { width, height } = box(el);
    return height - px(t, height) - px(b, height) <= 4 || width - px(l, width) - px(r, width) <= 4;
  };
  const popups = [...document.querySelectorAll('[role="dialog"], [role="alertdialog"], [aria-modal="true"], dialog[open], [role="listbox"]:not([aria-label="items selected"])')].filter(shown);
  const behindPopup = (p) => popups.some((d) => !p.contains(d));
  // Switched off for people using a screen reader or keyboard, and not just because a pop-up is open in front.
  const muted = (el) => { const p = el?.closest('[aria-hidden="true"], [inert]'); return Boolean(p) && !behindPopup(p); };
  const seen = (el) => Boolean(el) && inSight(el, box(el), el.parentElement, 4.01);
  // Sites often hide the real control and draw their own on top of it, or show only its label.
  const drawnOver = (el, up = 1) => {
    const r = box(el); const x = (r.left + r.right) / 2; const y = (r.top + r.bottom) / 2;
    for (let p = el.parentElement; p && up > 0; p = p.parentElement, up--) {
      if ([...p.children].some((k) => {
        const b = box(k);
        return !k.contains(el) && !k.matches('input, textarea, select') && x > b.left - 4 && x < b.right + 4 && y > b.top - 4 && y < b.bottom + 4 && seen(k);
      })) return true;
    }
    return false;
  };
  const uploadArea = (el) => {
    if ([el.previousElementSibling, el.nextElementSibling].some((k) => k?.matches('button, label, [role="button"]') && seen(k))) return true;
    for (let p = el.parentElement, i = 0; p && i < 3; p = p.parentElement, i++) {
      if (p.querySelectorAll('input, textarea, select').length > 1) return false;
      if (seenText(p) || [...p.querySelectorAll('button, [role="button"], svg, img')].some(seen)) return true;
    }
    return false;
  };
  // Boxes a person cannot see are bait for robots, so they are never listed.
  const canSee = (el) => {
    // Even a 1px box measures about 7px with its border and padding, which is still nothing a person would notice.
    const speck = box(el).height < 10 || (box(el).width < 10 && el.getAttribute('role') !== 'combobox');
    if (seen(el) && !muted(el) && !speck) return true;
    if (muted(el.parentElement)) return false; // a drawn control may hide only the real one
    if (/^(radio|checkbox)$/.test(el.type)) return [...(el.labels || [])].some(seen) || drawnOver(el);
    if (el.type === 'file') return [...(el.labels || [])].some(seen) || uploadArea(el);
    if (!shown(el) || speck) return false;
    if (el.getAttribute('role') === 'combobox') return chosenEls(el).some(seen) || drawnOver(el, 3); // some fade the typing area once something is chosen
    return (el.tagName === 'SELECT' || el.getAttribute('role') === 'spinbutton') && drawnOver(el);
  };
  // Workday shrinks its month and year boxes to nothing, and makes the typing area of a used search box see-through. There, look at the box around them.
  const canUse = (el) => {
    if (canSee(el)) return true;
    const r = box(el);
    const date = el.getAttribute('role') === 'spinbutton';
    if (date && r.width > 4 && r.height > 4) return false;
    const around = el.closest(date ? '[data-automation-id^="formField"]' : '[data-automation-id="multiSelectContainer"]');
    return seen(around) && !muted(around);
  };
  // The words of an element, without the ones a person cannot see (see-through, off the page, tiny).
  const seenText = (el) => {
    if (!el) return '';
    let out = ''; let hid = false;
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) {
      const n = walk.currentNode; const p = n.parentElement;
      if (!n.nodeValue.trim()) { out += ' '; continue; }
      const range = document.createRange(); range.selectNodeContents(n);
      const s = getComputedStyle(p);
      if (!inSight(p, range.getBoundingClientRect(), p, 2) || /^rgba.*, 0\)$/.test(s.color)) { hid = true; continue; }
      out += s.display.startsWith('inline') ? n.nodeValue : ` ${n.nodeValue} `;
    }
    return hid ? out.trim() : el.innerText;
  };
  // A name that is hidden as a whole is still used: many good sites name a box only for screen readers.
  const words = (el) => { const t = seenText(el); return clean(t) ? t : el?.innerText || ''; };
  const byIds = (ids) => clean((ids || '').split(/\s+/).map((i) => words(document.getElementById(i))).join(' '));
  const formField = (el) => el.closest('[data-automation-id^="formField"], fieldset, .field, .form-field');
  const labelEl = (el) => (el.labels && el.labels[0]) || null;

  const labelOf = (el) => {
    if (el.dataset.osLabel) return el.dataset.osLabel; // left by sites/index.js
    const l = labelEl(el);
    if (l && clean(words(l))) return words(l);
    const by = byIds(el.getAttribute('aria-labelledby'));
    if (by) return by;
    const wrap = formField(el);
    if (wrap) {
      const h = wrap.querySelector('legend, label, [data-automation-id="richText"]');
      if (h && clean(words(h))) return words(h);
    }
    return el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.name || '';
  };
  const groupLabel = (g) => {
    if (g.dataset.osLabel) return g.dataset.osLabel;
    const lg = g.querySelector(':scope > legend, :scope > label, legend');
    return (lg && words(lg)) || byIds(g.getAttribute('aria-labelledby')) || g.getAttribute('aria-label') || '';
  };
  const sectionOf = (el) => {
    if (el.dataset.osSection) return el.dataset.osSection;
    for (let p = el.parentElement; p; p = p.parentElement) {
      if (p.getAttribute('role') !== 'group') continue;
      // On real Workday the heading sits a few boxes deep, and is only tied to its group by id.
      const by = document.getElementById(p.getAttribute('aria-labelledby') || '');
      const h = by?.matches('h2, h3, h4, h5, h6') ? by : p.querySelector(':scope > h2, :scope > h3, :scope > h4, :scope > h5');
      const name = byIds(p.getAttribute('aria-labelledby')) || (h && words(h)) || '';
      if (h && clean(name)) return clean(name, 200);
    }
    return '';
  };
  const isRequired = (el, raw) =>
    el.required || Boolean(el.dataset.osRequired) || Boolean(el.closest('[data-os-group]')?.dataset.osRequired) || el.getAttribute('aria-required') === 'true' || /[*✱]\s*$/.test((raw || '').trim()) ||
    /\brequired\b/i.test(el.getAttribute('aria-label') || '');

  const fields = [];
  let code = false;
  const ids = new Set();
  // A box that says "robots only" or "leave this blank" means it. "Leave this blank if you have none" is a normal question.
  const forRobots = (t) => /\b(ro)?bots? only\b/i.test(t) || (/\bleave (this|it)( \w+)? (blank|empty)\b|\bdo(n.t| not) fill( (this|it))?( (in|out))?( (field|box))?\W*$/i.test(t) &&
    !/\b(if|unless|when|until)\b/i.test(t.replace(/if you(.re| are) (a )?human/i, '')));
  const add = (el, type, rawLabel, extra = {}) => {
    const label = clean(rawLabel);
    if (!label || forRobots(clean(rawLabel, Infinity))) return null;
    const section = sectionOf(el);
    let id = section && section !== label ? `${section} / ${label}` : label;
    let n = 2;
    const base = id;
    while (ids.has(id)) id = `${base} (${n++})`;
    ids.add(id);
    fields.push({ el, id, section, label, type, required: isRequired(el, rawLabel), value: '', ...extra });
    return fields.at(-1);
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
  const chosenEls = (input) =>
    [...searchBox(input).querySelectorAll('[role="listbox"][aria-label="items selected"] [role="option"], [data-automation-id="selectedItem"]')];
  const chosen = (input) => chosenEls(input).map((o) => clean(words(o), 200)).filter((v, i, a) => v && a.indexOf(v) === i);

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

    const picker = el.closest('[data-automation-id="multiSelectContainer"]');
    if (!canUse(el)) continue;

    if (type === 'file') {
      const f = add(el, 'file', clean(labelOf(el)).replace(/^(drop files here|select files?)$/i, '') || sectionOf(el) || 'Upload');
      if (f && /[*✱]\s*$/.test(labelOf(el).trim())) f.required = true;
      const zone = el.closest('[role="group"]') || el.parentElement;
      if (f) f.value = 'osValue' in el.dataset ? el.dataset.osValue : (el.files && el.files[0]?.name) || (zone?.innerText.match(/[^\n/\\]+\.(pdf|docx?|txt|rtf)\b/i) || [''])[0];
      continue;
    }

    if (el.getAttribute('role') === 'spinbutton') {
      let g = el.closest('[data-automation-id^="formField"], fieldset, .field') || el.parentElement;
      while (g.parentElement && g.parentElement.querySelectorAll('[role="spinbutton"]').length === g.querySelectorAll('[role="spinbutton"]').length && !g.matches('[data-automation-id^="formField"], fieldset, .field')) g = g.parentElement;
      if (doneGroups.has(g)) continue;
      doneGroups.add(g);
      const parts = [...g.querySelectorAll('[role="spinbutton"]')].filter(canUse);
      const names = parts.map((p) => p.getAttribute('aria-label') || '');
      const val = parts.map((p) => p.getAttribute('aria-valuetext') || p.getAttribute('aria-valuenow') || p.value || '');
      const f = add(el, 'date', groupLabel(g) || labelOf(el), {
        format: names.map((x) => (/month/i.test(x) ? 'MM' : /day/i.test(x) ? 'DD' : 'YYYY')).join('/'), parts,
      });
      if (f) f.value = val.every((v) => /^\d+$/.test(v)) ? val.map((v, i) => (/year/i.test(names[i]) ? v : v.padStart(2, '0'))).join('/') : '';
      continue;
    }

    if (type === 'radio' || type === 'checkbox') {
      const g = el.closest('[data-os-group], fieldset, [role="radiogroup"], [data-automation-id$="CheckboxGroup"]') || (type === 'radio' ? formField(el) : null);
      const peers = g
        ? [...g.querySelectorAll(`input[type="${type}"]`)]
        : type === 'radio' && el.name ? [...document.querySelectorAll('input[type="radio"]')].filter((r) => r.name === el.name) : [el];
      if (peers.length > 1 || type === 'radio') {
        const key = g || el.name;
        if (doneGroups.has(key)) continue;
        doneGroups.add(key);
        const inView = peers.filter(canSee);
        const opts = cleanAll(inView.map(labelOf));
        const outer = g ? groupLabel(g) || (g.parentElement && formField(g.parentElement) && groupLabel(formField(g.parentElement))) : '';
        const f = add(inView[0], type === 'radio' ? 'choice' : 'choices', outer || opts.join(' / '), { options: opts, peers: inView });
        if (f) f.value = opts.filter((_, i) => inView[i].checked).join('; ');
      } else {
        const f = add(el, 'checkbox', labelOf(el));
        if (f) {
          f.value = el.checked ? 'yes' : '';
          // "Check this box to confirm the statement above" means nothing without the statement, so the whole of it comes along.
          let g = el.parentElement;
          while (g && g !== document.body && !(g.getAttribute('role') === 'group' && sectionOf(el) && clean(seenText(g)).startsWith(sectionOf(el)))) g = g.parentElement;
          if (g && g !== document.body && /\b(above|below|following|statement|terms|agree|consent|acknowledge|certify|confirm)\b/i.test(f.label)) f.about = clean(seenText(g), Infinity);
        }
      }
      continue;
    }

    if (el.tagName === 'SELECT') {
      const names = cleanAll([...el.options].map((o) => o.textContent));
      const prompt = (i) => !names[i] || (i === 0 && el.options[0].value === '') || /^(select|choose)( one)?\b/i.test(names[i]); // "Click here" with nothing behind it is not an answer
      const f = add(el, 'select', labelOf(el), { names, options: names.filter((_, i) => !prompt(i) && getComputedStyle(el.options[i]).display !== 'none') });
      if (f) f.value = el.selectedIndex < 0 || prompt(el.selectedIndex) ? '' : names[el.selectedIndex];
      continue;
    }
    if (el.tagName === 'BUTTON') {
      const f = add(el, 'dropdown', labelOf(el));
      const t = clean(words(el), 200);
      if (f) { f.value = /^select one/i.test(t) ? '' : t; f.required = f.required || /\*/.test(formField(el)?.innerText.split('\n').slice(0, 2).join(' ') || ''); }
      continue;
    }
    if (picker || el.placeholder === 'Search' || el.getAttribute('role') === 'combobox' || el.getAttribute('aria-autocomplete') === 'list') {
      const f = add(el, 'search', labelOf(el));
      if (f) f.value = chosen(el).join('; ') || (picker || el.placeholder === 'Search' ? '' : el.value);
      continue;
    }
    const f = add(el, el.tagName === 'TEXTAREA' ? 'long_text' : 'text', labelOf(el));
    if (f) f.value = el.value;
  }

  const buttons = [...document.querySelectorAll('button, a[role="button"], input[type="submit"], a')].filter(shown)
    .map((el) => ({ el, text: clean(el.innerText || el.value), section: sectionOf(el) })).filter((b) => b.text && b.text.length < 60);
  const has = (re) => buttons.some((b) => re.test(b.text));

  const body = document.body.innerText;
  const step = clean((document.querySelector('[data-automation-id="progressBarActiveStep"]') || document.querySelector('[aria-current="step"]'))?.innerText, 200).replace(/^current step \d+ of \d+ ?/i, '');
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
    .map((e) => clean(seenText(e), 300)).filter((t) => t && /error|required|invalid|must|enter|select/i.test(t) && !/page is loaded/i.test(t));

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
    if (f.parts) f.parts.forEach((p, i) => tag(p, `part-${i}`));
    // The filler finds an option by its text, so it has to read the same cleaned text that was listed.
    if (f.names) f.names.forEach((t, i) => Object.defineProperty(f.el.options[i], 'text', { value: t, configurable: true }));
    if (f.type === 'search') { // the little x on the last chosen item, and the box itself in case the typing area is too small to click
      const b = searchBox(f.el);
      const x = [...b.querySelectorAll('[data-automation-id="DELETE_charm"]')].at(-1);
      if (x) tag(x, 'remove');
      tag(f.el.closest('[data-automation-id="multiselectInputContainer"], [data-automation-id="multiSelectContainer"]') || b, 'box');
    }
  }
  if (arg.markButton) {
    const re = new RegExp(arg.markButton.text, 'i');
    const b = buttons.find((x) => re.test(x.text) && (!arg.markButton.section || x.section === arg.markButton.section));
    if (!b) return null;
    tag(b.el, 'button');
  }
  return {
    loading, url: location.href, title: clean(document.title, 200), step, kind,
    heading: ['[data-automation-id="jobTitleHeading"], [data-automation-id="jobPostingHeader"]', 'h1, h2'].flatMap((q) => [...document.querySelectorAll(q)]).map((h) => clean(seenText(h), 200)).find(Boolean) || '',
    fields: fields.map(({ el, peers, parts, names, ...f }) => f),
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
      if (getComputedStyle(o).opacity < 0.1 || o.getBoundingClientRect().height < 2) return;
      const c = [...o.innerText.replace(/(?![\t-\r])[\p{Cc}\p{Cf}\u034f\u115f\u1160\u3164\uffa0\ufe00-\ufe0f\u{e0000}-\u{e0fff}]/gu, '').replace(/\s+/g, ' ').trim()];
      const t = c.length <= 200 ? c.join('') : `${c.slice(0, 140).join('').trim()} ... ${c.slice(-50).join('').trim()}`; // shortened the same way as scanPage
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
