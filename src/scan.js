// Runs INSIDE the web page. Turns a job form into a short list of questions.
// Must stay self-contained: Playwright serialises this function and sends it to the page.
// arg.mark = id of a field (or button) to tag with data-opensubmit so the filler can grab it.
export function scanPage(arg = {}) {
  // Some sites build every box as a web component. deep() also finds what is inside those, up() climbs back out, and near() is closest() with up().
  const deep = (sel, root = document) => [...(root.shadowRoot ? deep(sel, root.shadowRoot) : []), ...[...root.querySelectorAll('*')].flatMap((e) => [...(e.matches(sel) ? [e] : []), ...(e.shadowRoot ? deep(sel, e.shadowRoot) : [])])];
  const up = (el) => el.assignedSlot || el.parentElement || el.getRootNode().host || null;
  const near = (el, sel) => { let p = el; while (p && !p.matches(sel)) p = up(p); return p || null; };
  const holds = (p, el) => { for (let q = el; q; q = up(q)) if (q === p) return true; return false; };
  const byId = (el, id) => (id && (el.getRootNode().getElementById?.(id) || document.getElementById(id))) || null;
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
    for (let p = el; p; p = up(p)) {
      const s = getComputedStyle(p);
      opacity *= Number(s.opacity);
      if (opacity < 0.1 || clippedAway(p, s)) return false;
    }
    let pos = from === el ? 'static' : getComputedStyle(el).position;
    for (let p = from; p && p !== document.body && p !== document.documentElement; p = up(p)) {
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
  const popups = deep('[role="dialog"], [role="alertdialog"], [aria-modal="true"], dialog[open], [role="listbox"]:not([aria-label="items selected"])').filter(shown);
  const behindPopup = (p) => popups.some((d) => !holds(p, d));
  // Switched off for people using a screen reader or keyboard, and not just because a pop-up is open in front.
  const muted = (el) => { const p = el && near(el, '[aria-hidden="true"], [inert]'); return Boolean(p) && !behindPopup(p); };
  const seen = (el) => Boolean(el) && inSight(el, box(el), up(el), 4.01);
  // Sites often hide the real control and draw their own on top of it, or show only its label.
  const drawnOver = (el, levels = 1) => {
    const r = box(el); const x = (r.left + r.right) / 2; const y = (r.top + r.bottom) / 2;
    for (let p = el.parentElement; p && levels > 0; p = p.parentElement, levels--) {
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
    if (muted(up(el))) return false; // a drawn control may hide only the real one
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
  const byIds = (ids, from = document.body) => clean((ids || '').split(/\s+/).map((i) => words(byId(from, i))).join(' '));
  const formField = (el) => el.closest('[data-automation-id^="formField"], fieldset, .field, .form-field');
  const labelEl = (el) => (el.labels && el.labels[0]) || null;

  const labelOf = (el) => {
    if (el.dataset.osLabel) return el.dataset.osLabel; // left by sites/index.js
    const l = labelEl(el);
    // A label around a typing box can also hold the list of suggestions, so there only the words before the box count.
    if (l?.contains(el) && !/^(radio|checkbox|file)$/.test(el.type)) {
      const said = [];
      for (let p = el; p !== l; p = p.parentElement) for (let k = p.previousElementSibling; k; k = k.previousElementSibling) { const t = seenText(k); if (clean(t)) said.unshift(t.trim()); }
      if (clean(said.join(' '))) return said.join(' ');
    }
    if (l && clean(words(l))) return words(l);
    const by = byIds(el.getAttribute('aria-labelledby'), el);
    if (by) return by;
    const wrap = formField(el);
    if (wrap) {
      const h = wrap.querySelector('legend, label, [data-automation-id="richText"]');
      if (h && clean(words(h))) return words(h);
    }
    const hint = el.getAttribute('placeholder') || '';
    // "Type here" is no name for a box, so then use the words just before it.
    const vague = !hint || /^(type|enter|select|choose|search|your answer|write|start typing|e\.?g|ex(ample)?\b|https?:|\S+@|[+(]?\d|mm|dd|yyyy)/i.test(hint);
    return el.getAttribute('aria-label') || (vague && before(el)) || hint || el.name || '';
  };
  // The words just before something, when the page doesn't tie a name to it. Stops at the first other question, so it never borrows a name from one.
  const BOXES = 'input:not([type="hidden"]), textarea, select, [role="combobox"], [role="radio"], [role="checkbox"], [role="switch"], [contenteditable="true"]';
  const before = (el, stop = (k) => k.matches(BOXES) || k.querySelector(BOXES)) => {
    for (let p = el, up = 0; p && p !== document.body && up < 6 && !p.matches('form'); p = p.parentElement, up++) {
      const said = [];
      for (let k = p.previousElementSibling; k; k = k.previousElementSibling) {
        if (stop(k)) return said.join(' ');
        const t = k.matches('script, style, template') || !shown(k) ? '' : clean(seenText(k), 300);
        if (t && !k.matches('button, a') && !(said.length && /^H[1-4]$/.test(k.tagName))) said.unshift(/[*\u2731]\s*$/.test(seenText(k)) ? `${t} *` : t);
        if (said.join(' ').length > 300) break;
      }
      if (said.length) return said.join(' ');
    }
    return '';
  };
  // Controls a site draws itself, such as <div role="radio">. They carry their own words.
  const drawn = (el) => /^(radio|checkbox|switch)$/.test(el.getAttribute('role') || '') && el.tagName !== 'INPUT';
  const tickLabel = (el) => (el.dataset.osLabel ? el.dataset.osLabel : drawn(el) ? byIds(el.getAttribute('aria-labelledby'), el) || el.getAttribute('aria-label') || clean(words(el)) && words(el) || words(labelEl(el) || el.nextElementSibling) || '' : labelOf(el));
  const ticked = (el) => (drawn(el) ? el.getAttribute('aria-checked') === 'true' : el.checked);
  // Some libraries keep a hidden real box next to the drawn one.
  const twin = (el) => el.tagName === 'INPUT' && el.getAttribute('aria-hidden') === 'true' && ([...(el.parentElement?.children || [])].some(drawn) || Boolean(el.parentElement?.closest('[role="radio"], [role="checkbox"], [role="switch"]')));
  const groupLabel = (g) => {
    if (g.dataset.osLabel) return g.dataset.osLabel;
    const lg = g.querySelector(':scope > legend, :scope > label, legend');
    return (lg && words(lg)) || byIds(g.getAttribute('aria-labelledby'), g) || g.getAttribute('aria-label') || '';
  };
  const sectionOf = (el) => {
    if (el.dataset.osSection) return el.dataset.osSection;
    for (let p = up(el); p; p = up(p)) {
      if (p.getAttribute('role') !== 'group') continue;
      // On real Workday the heading sits a few boxes deep, and is only tied to its group by id.
      const by = byId(p, p.getAttribute('aria-labelledby'));
      const h = by?.matches('h2, h3, h4, h5, h6') ? by : p.querySelector(':scope > h2, :scope > h3, :scope > h4, :scope > h5');
      const name = byIds(p.getAttribute('aria-labelledby'), p) || (h && words(h)) || '';
      if (h && clean(name)) return clean(name, 200);
    }
    return '';
  };
  const isRequired = (el, raw) =>
    el.required || Boolean(el.dataset.osRequired) || Boolean(near(el, '[data-os-group]')?.dataset.osRequired) || el.getAttribute('aria-required') === 'true' || /^[*✱]\s+\S|[*✱]\s*$|[([]required[)\]]$/i.test((raw || '').trim()) ||
    /\brequired\b/i.test(el.getAttribute('aria-label') || '') || ringRequired(el.closest('[role="radiogroup"]'));
  const ringRequired = (g) => Boolean(g) && (g.getAttribute('aria-required') === 'true' || (g.getAttribute('aria-labelledby') || '').split(/\s+/).some((i) => /[*\u2731]\s*$/.test(document.getElementById(i)?.innerText.trim() || '')));

  const fields = [];
  let code = false;
  const ids = new Set();
  // A box that says "robots only" or "leave this blank" means it. "Leave this blank if you have none" is a normal question.
  const forRobots = (t) => /\b(ro)?bots? only\b/i.test(t) || (/\bleave (this|it)( \w+)? (blank|empty)\b|\bdo(n.t| not) fill( (this|it))?( (in|out))?( (field|box))?\W*$/i.test(t) &&
    !/\b(if|unless|when|until)\b/i.test(t.replace(/if you(.re| are) (a )?human/i, '')));
  const add = (el, type, rawLabel, extra = {}) => {
    // "* First name" and "First name (required)" are both just "First name".
    const label = clean(rawLabel).replace(/^[*✱]\s+(?=\S)/, '').replace(/(?<=\S)\s*[([]required[)\]]$/i, '');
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

  // Tick boxes that share a name and differ in value are the choices of one question.
  const sameName = (el) => {
    const all = [...el.form.querySelectorAll('input[type="checkbox"]')].filter((c) => c.name === el.name && canSee(c));
    return all.length > 1 && new Set(all.map((c) => c.value)).size === all.length ? all : [el];
  };
  const doneGroups = new Set();
  const all = deep('input, textarea, select, button[aria-haspopup="listbox"], [data-os-kind], [role="radio"], [role="checkbox"], [role="switch"], [role="combobox"], [contenteditable="true"], [contenteditable=""]');
  for (const el of all) {
    const own = /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName);
    // Rows of an open list are not questions, and a box around a real input is not a second one.
    if (!own && !el.dataset.osKind && (el.querySelector('input:not([type="hidden"]):not([aria-hidden="true"]), textarea, select, [contenteditable="true"]') || el.parentElement?.closest('[role="listbox"], [role="menu"], [role="grid"], [role="tree"], [contenteditable="true"]') || el.getAttribute('aria-disabled') === 'true')) continue;
    if (twin(el)) continue;
    const type = drawn(el) ? (el.getAttribute('role') === 'radio' ? 'radio' : 'checkbox') : (el.type || '').toLowerCase();
    if (el.disabled || type === 'hidden' || type === 'submit' || type === 'button' && el.tagName === 'INPUT') continue;

    if (type === 'password') continue; // never listed, never filled
    if (el.dataset.osSkip) continue;
    if (el.autocomplete === 'one-time-code' || (type !== 'checkbox' && type !== 'radio' && /one.?time (pass)?code|verification code|security code|passcode|\botp\b/i.test(labelOf(el)))) { code ||= shown(el); continue; }
    if (el.dataset.osKind && type !== 'file') {
      const yesno = el.dataset.osKind === 'yesno';
      const f = add(el, yesno ? 'choice' : el.dataset.osKind, labelOf(el), yesno ? { yesno, options: ['Yes', 'No'] } : {});
      if (f) f.value = el.dataset.osValue || '';
      continue;
    }

    const picker = el.closest('[data-automation-id="multiSelectContainer"]');
    if (!canUse(el)) continue;

    if (type === 'file') {
      // "Attach" says what the button does, not which file is wanted.
      const wants = clean(labelOf(el)).replace(/^(drop files here|((attach|upload|choose|browse|select|add)( (a |your )?(files?|documents?))?( here)?))$/i, '');
      const holder = el.closest('[role="group"]');
      const f = add(el, 'file', wants || sectionOf(el) || (holder && groupLabel(holder)) || before(el) || 'Upload');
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
      const g = near(el, '[data-os-group], fieldset, [role="radiogroup"], [data-automation-id$="CheckboxGroup"]') || (type === 'radio' ? formField(el) : null);
      const peers = g
        ? deep(`input[type="${type}"], [role="${type}"]:not(input)`, g).filter((p) => !twin(p) && !(drawn(p) && p.querySelector('input:not([aria-hidden="true"])')))
        : type === 'radio' && el.name ? deep('input[type="radio"]').filter((r) => r.name === el.name)
          : type === 'checkbox' && el.name && el.form ? sameName(el) : [el];
      if (peers.length > 1 || type === 'radio') {
        const key = g || el.name;
        if (doneGroups.has(key)) continue;
        doneGroups.add(key);
        const inView = peers.filter(canSee);
        const outer = g ? groupLabel(g) || (g.parentElement && formField(g.parentElement) && groupLabel(formField(g.parentElement))) : '';
        // Some sites repeat the whole question in each choice, for screen readers.
        const ask = clean(outer, Infinity); const texts = inView.map((p) => clean(tickLabel(p), Infinity));
        const opts = cleanAll(ask.length > 5 && texts.every((t) => t.startsWith(ask) && t.length > ask.length) ? texts.map((t) => t.slice(ask.length)) : inView.map(tickLabel));
        const f = add(inView[0], type === 'radio' ? 'choice' : 'choices', outer || before(g && !g.matches('fieldset') ? g : inView[0]) || opts.join(' / '), { options: opts, peers: inView });
        if (f) f.value = opts.filter((_, i) => ticked(inView[i])).join('; ');
      } else {
        // "Acknowledge" means little without the question over it, so a box alone in its group carries both.
        const over = g?.matches('fieldset, [data-os-group]') ? groupLabel(g) : ''; const own = tickLabel(el);
        const both = clean(over) && clean(own) && !clean(over, Infinity).includes(clean(own, Infinity)) && !clean(own, Infinity).includes(clean(over, Infinity));
        const f = add(el, 'checkbox', both ? `${clean(over, Infinity)}: ${own}${/[*✱]\s*$/.test(over.trim()) ? ' *' : ''}` : own);
        if (f) {
          f.value = ticked(el) ? 'yes' : '';
          if (drawn(el) && before(el)) f.about = clean(before(el));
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
    if (!own && el.isContentEditable) { const f = add(el, 'long_text', labelOf(el)); if (f) f.value = el.innerText.trim(); continue; }
    if (!own) {
      const f = add(el, 'dropdown', labelOf(el));
      const t = clean(el.dataset.osValue ?? words(el), 200);
      if (f) { f.value = /^select one|^(please )?(select|choose|pick)( (an?|the|your|from|option)\b.*)?( ?(\.{3}|\u2026))?$/i.test(t) || 'placeholder' in el.dataset ? '' : t; f.required = f.required || /\*/.test(formField(el)?.innerText.split('\n').slice(0, 2).join(' ') || ''); }
      continue;
    }
    if (picker || el.placeholder === 'Search' || el.getAttribute('role') === 'combobox' || el.getAttribute('aria-autocomplete') === 'list') {
      const f = add(el, 'search', labelOf(el));
      if (f) f.value = chosen(el).join('; ') || (picker || el.placeholder === 'Search' ? '' : el.value);
      continue;
    }
    const shape = (el.placeholder || '').trim().toUpperCase(); // a box that says MM/YYYY wants exactly that
    // A calendar that opens under the box also takes a typed date.
    const calendar = el.tagName === 'INPUT' && Boolean(el.closest('.react-datepicker__input-container')) && /^((pick|select|choose)( a)? date\W*)?$/i.test(el.placeholder || '');
    const f = add(el, el.tagName === 'TEXTAREA' ? 'long_text' : 'text', labelOf(el), /^(MM|DD|YYYY)([/-](MM|DD|YYYY))+$/.test(shape) ? { format: shape } : calendar ? { format: 'MM/DD/YYYY', calendar } : {});
    if (f) f.value = el.value;
  }

  const buttons = deep('button, a[role="button"], input[type="submit"], a').filter(shown)
    .map((el) => ({ el, text: clean(el.dataset.osLabel || el.innerText || el.value), section: sectionOf(el) })).filter((b) => b.text && b.text.length < 60);
  const has = (re) => buttons.some((b) => re.test(b.text));
  // Many job pages have a small search or "email me jobs" form. That is not the application.
  const APPLY = new RegExp(arg.apply || '^(apply|apply now|apply for this job)$', 'i');
  const small = fields.length < 4 && fields.every((f) => near(f.el, 'form, [role="search"]') && !/^(file|long_text)$/.test(f.type));
  const aside = (f) => { const p = near(f.el, 'form, [role="search"]'); const b = deep('button, input[type="submit"]', p).map((x) => clean(x.innerText || x.value)); return p.matches('[role="search"]') || (b.length > 0 && b.every((x) => /^(search|find|go|subscribe|sign up|notify me|join|get|create|set up)?( (jobs?|roles?|job alerts?|alerts?|updates|newsletter|now))?$/i.test(x))); };
  const jobPage = small && buttons.some((b) => APPLY.test(b.text) && fields.every((f) => !holds(near(f.el, 'form, [role="search"]'), b.el)));

  const body = [document.body, ...deep('*').filter((e) => e.shadowRoot).flatMap((e) => [...e.shadowRoot.children]).filter(shown)].map((e) => e.innerText).join('\n');
  const step = clean((document.querySelector('[data-automation-id="progressBarActiveStep"]') || deep('[aria-current="step"]')[0])?.innerText, 200).replace(/^current step \d+ of \d+ ?/i, '');
  // Turnstile leaves its answer in a hidden box, and its frame can be out of reach. Once answered it is not a CAPTCHA any more.
  const cf = deep('input[name="cf-turnstile-response"]');
  const captcha = cf.some((i) => !i.value && shown(i.parentElement)) || deep('iframe').some((f) => /recaptcha|hcaptcha|turnstile|captcha/i.test(f.src || f.title) && !(/turnstile/i.test(f.src) && cf.length && cf.every((i) => i.value)) && !/size=invisible/i.test(f.src) && !f.closest('.grecaptcha-badge') && getComputedStyle(f).visibility !== 'hidden' && box(f).height > 40 && box(f).width > 40);
  // A real form that is still open wins over a stray sentence. "Have you previously applied to Acme?" is a question, not news.
  const isForm = !jobPage && fields.length > 3 && fields.some((f) => f.required || /^(file|long_text)$/.test(f.type));
  const solved = deep('[name="g-recaptcha-response"], [name="h-captcha-response"]').some((i) => i.value);
  let kind = 'unknown';
  if (document.documentElement.dataset.osClosed) kind = 'closed';
  else if (!isForm && /page you are looking for doesn.t exist|no longer accepting|job is no longer|position has been filled/i.test(body)) kind = 'closed';
  else if (!fields.length && /^(404\b.{0,40}|(job|page|position) not found|(the )?(job|page|position) (you requested )?(was|could) not (be )?found)[.!]?$/im.test(body)) kind = 'closed';
  else if (/(?<!\b(have|if|whether|unless|had|when|did) )\byou(.ve| have)? (already|previously) applied\b(?![^.!\n]*\?)|(?<!\b(have|if|whether|unless|had|when|did) you (have )?)already (applied|submitted an application) (to|for) this(?![^.!\n]*\?)/i.test(body)) kind = 'already_applied';
  else if (/application (was |has been )?(submitted|received)|thank(s| you) for (applying|your application)/i.test(body) && !fields.length) kind = 'submitted';
  else if (captcha && !solved && !isForm) kind = 'captcha'; // on a form it is left for last, and Submit waits for it
  else if (deep('input[type="password"]').some(shown) || code || document.documentElement.dataset.osLogin) kind = 'login';
  else if (!fields.length && has(/^(sign in|log in|continue|sign up) with (email|google|apple|linkedin)/i) || /verify your (account|email)|verification email/i.test(body) && !fields.length) kind = 'login';
  else if (/^review$/i.test(step)) kind = 'review';
  else if (has(/^apply manually$/i)) kind = 'apply_choice';
  else if (!jobPage && !(small && fields.every(aside)) && fields.some((f) => f.type !== 'search' || f.required)) kind = 'form';
  else if (has(APPLY)) kind = 'job';

  // Everything on the page that can be clicked or typed in, for the AI to choose from on a site OpenSubmit doesn't know.
  // The facts next to each name (submits, boxes, peers ...) are for the checks in guide.js.
  function listThings() {
    const out = []; const roots = [document];
    for (const r of roots) for (const e of r.querySelectorAll('*')) if (e.shadowRoot) roots.push(e.shadowRoot);
    const hosts = (el) => { const h = []; for (let r = el.getRootNode(); r.host; r = r.host.getRootNode()) h.push(r.host); return h; };
    const REAL = 'a[href], button, input, textarea, select, summary, [role="button"], [role="link"], [role="radio"], [role="checkbox"], [role="switch"], [role="tab"], [role="option"], [role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], [role="combobox"], [role="gridcell"], [role="treeitem"], [contenteditable="true"], [aria-haspopup]';
    const typeable = (el) => el.isContentEditable || (el.tagName === 'TEXTAREA' && !el.readOnly) || (el.tagName === 'INPUT' && !el.readOnly && !/^(checkbox|radio|file|submit|button|image|range|color|reset)$/.test(el.type));
    const els = roots.flatMap((r) => [...r.querySelectorAll('*')]).filter((el) => {
      if (el.closest('svg') || el.disabled || el.getAttribute('aria-disabled') === 'true') return false;
      if (el.matches(REAL)) return !/^(hidden|password)$/.test(el.type) && !twin(el);
      if (el.matches('label, html, body') || el.closest(REAL)?.contains(el) || (el.closest('label') && ![...el.closest('label').querySelectorAll('input, textarea')].some(typeable))) return false;
      // Sites also make plain boxes clickable. The hand shaped mouse pointer gives them away.
      const hand = (x) => Boolean(x) && getComputedStyle(x).cursor === 'pointer';
      // Some lists of suggestions are clickable as a whole. Then each row counts, not the list.
      const rows = (x) => hand(x) && /result|option|suggest|menu|list|dropdown/i.test(`${x.className} ${x.id}`) && x.children.length > 0 && [...x.children].every((k) => k.tagName === x.children[0].tagName && k.innerText?.trim()) && ![...x.childNodes].some((k) => k.nodeType === 3 && k.nodeValue.trim());
      return hand(el) && !rows(el) && (!hand(el.parentElement) || rows(el.parentElement)) && !el.querySelector(REAL);
    });
    const nameOf = (el) => {
      if (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) && !/^(submit|button|image)$/.test(el.type)) return clean(tickLabel(el), 200);
      return clean(words(el) || el.value || el.getAttribute('aria-label') || byIds(el.getAttribute('aria-labelledby'), el) || el.title || el.querySelector('img')?.alt, 200);
    };
    const inPopup = (el) => Boolean(el.closest('[role="listbox"], [role="menu"], [role="grid"], [role="tree"]'));
    for (const el of els) {
      const real = /^(checkbox|radio|file)$/.test(el.type) || el.tagName === 'SELECT';
      if (!(real ? canSee(el) : seen(el) && !muted(el)) || !hosts(el).every(seen)) continue;
      const name = nameOf(el);
      if (!name || forRobots(name)) continue;
      const role = el.getAttribute('role') || ''; const form = el.closest('form');
      let field = fields.find((f) => f.el === el || f.peers?.includes(el));
      // Small buttons next to a box, such as "Toggle flyout" or "Attach", say nothing about which box they belong to.
      let near1 = null;
      if (!field && !/^(INPUT|TEXTAREA|SELECT|A)$/.test(el.tagName)) for (let p = el.parentElement, i = 0; p && i < 5 && !near1; p = p.parentElement, i++) { const inside = fields.filter((f) => p.contains(f.el) || f.peers?.some((x) => p.contains(x))); if (inside.length > 1) break; [near1] = inside; }
      const arrow = near1 && /^(search|dropdown|list)$/.test(near1.type) && /^(toggle|open|show|expand|flyout|arrow|menu|options|dropdown|drop down|list|select|choose|[\u25bc\u25be\u2304])/i.test(name);
      if (arrow) field = near1;
      const like = (k) => k.tagName === el.tagName && (k.getAttribute('role') || '') === role;
      const group = [el.parentElement, el.parentElement?.parentElement].find((p) => p && els.filter((k) => p.contains(k) && like(k)).length > 1);
      const peers = group ? els.filter((k) => group.contains(k) && like(k)) : [];
      let link = '';
      if (el.tagName === 'A') { try { const u = new URL(el.href); if (/^http/.test(u.protocol) && u.href.split('#')[0] !== location.href.split('#')[0]) link = u.href; else if (!/^(http|javascript)/.test(u.protocol)) link = u.href; } catch { /* no address */ } }
      const t = {
        el, name, link, question: field?.id || '', ...(near1 && !arrow ? { beside: near1.id } : {}),
        kind: el.tagName === 'SELECT' ? 'list' : typeable(el) ? 'box' : el.type === 'file' ? 'file' : link ? 'link' : /radio|checkbox|switch/.test(`${el.type} ${role}`) ? 'tick' : inPopup(el) || role === 'option' ? 'choice' : 'button',
        // A search box marked as a combobox is a box to type in; a button that says so opens a list.
        opens: !typeable(el) && (el.hasAttribute('aria-haspopup') || role === 'combobox' || el.hasAttribute('aria-expanded') || el.tagName === 'SUMMARY' || role === 'tab' || Boolean(arrow) || (el.tagName === 'INPUT' && el.readOnly)),
        plain: !el.matches(REAL), popup: inPopup(el),
        submits: /^(submit|image)$/.test(el.type) && Boolean(form) && /^(BUTTON|INPUT)$/.test(el.tagName),
        boxes: form ? [...form.querySelectorAll(BOXES)].filter((k) => k !== el && !/^(submit|button|image)$/.test(k.type) && shown(k)).length : 0,
        menu: Boolean(el.closest('nav, header, footer, [role="navigation"], [role="banner"], [role="contentinfo"]')) && !el.closest('form'),
        section: sectionOf(el), about: clean(before(peers[0] || el, (k) => k.matches(BOXES) || k.querySelector(BOXES) || els.some((x) => k.contains(x))), 300), peers: peers.map(nameOf).slice(0, 40), new_tab: el.target === '_blank',
        on: el.tagName === 'INPUT' && /radio|checkbox/.test(el.type) ? el.checked : ['aria-checked', 'aria-selected', 'aria-pressed'].some((a) => el.getAttribute(a) === 'true'),
        value: el.tagName === 'SELECT' ? clean(el.selectedOptions[0]?.textContent, 200) : el.isContentEditable ? el.innerText.trim() : typeable(el) ? el.value : '',
        required: isRequired(el, words(labelEl(el)) || ''),
        ...(el.tagName === 'SELECT' ? { options: [...el.options].map((o) => clean(o.textContent, 200)) } : {}),
        was: Boolean(arg.was) && el.getAttribute('data-opensubmit-thing') === arg.was,
      };
      out.push(t);
    }
    roots.forEach((r) => r.querySelectorAll('[data-opensubmit-thing]').forEach((e) => e.removeAttribute('data-opensubmit-thing')));
    out.forEach((t, i) => { t.n = i + 1; t.el.setAttribute('data-opensubmit-thing', `${arg.token || 0}-${t.n}`); });
    return out.map(({ el, ...t }) => t);
  }

  const errors = deep('[data-automation-id="errorMessage"], [data-automation-id="inputAlert"], [role="alert"], .error, [data-os-error]')
    .map((e) => clean(seenText(e), 300)).filter((t) => t && /error|required|invalid|must|enter|select/i.test(t) && !/page is loaded/i.test(t));

  // Parts of the page may still be on their way, such as the phone boxes on a real Workday page.
  // While the page itself is still arriving, the questions so far are not all of them.
  const loading = document.readyState === 'loading' || [...document.querySelectorAll('[data-automation-id*="loading" i], [aria-busy="true"], [role="progressbar"], [role="status"], span, div')]
    .some((e) => !e.children.length && /^loading(\.{3}|…)?$/i.test((e.innerText || '').trim()) && box(e).height > 0);
  deep('[data-opensubmit]').forEach((e) => e.removeAttribute('data-opensubmit'));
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
    ...(arg.things ? { things: listThings() } : {}),
    loading, captcha: captcha && !solved, url: location.href, title: clean(document.title, 200), step, kind,
    heading: ['[data-automation-id="jobTitleHeading"], [data-automation-id="jobPostingHeader"]', 'h1, h2'].flatMap((q) => deep(q)).map((h) => clean(seenText(h), 200)).find(Boolean) || '',
    fields: fields.map(({ el, peers, parts, names, ...f }) => f),
    buttons: buttons.map(({ text, section }) => ({ text, section })),
    errors: [...new Set(errors)].slice(0, 10),
  };
}

// Any open dropdown list on the page (the "items selected" chips are not a dropdown).
export function openLists() {
  const deep = (sel, root = document) => [...(root.shadowRoot ? deep(sel, root.shadowRoot) : []), ...[...root.querySelectorAll('*')].flatMap((e) => [...(e.matches(sel) ? [e] : []), ...(e.shadowRoot ? deep(sel, e.shadowRoot) : [])])];
  return deep('[role="listbox"]')
    .filter((l) => l.getAttribute('aria-label') !== 'items selected' && l.getBoundingClientRect().height > 20 && getComputedStyle(l).visibility !== 'hidden').length;
}

// Text of every option in the open list.
export function openOptions() {
  const deep = (sel, root = document) => [...(root.shadowRoot ? deep(sel, root.shadowRoot) : []), ...[...root.querySelectorAll('*')].flatMap((e) => [...(e.matches(sel) ? [e] : []), ...(e.shadowRoot ? deep(sel, e.shadowRoot) : [])])];
  const out = [];
  for (const l of deep('[role="listbox"]')) {
    if (l.getAttribute('aria-label') === 'items selected' || l.getBoundingClientRect().height <= 20) continue;
    deep('[role="option"]', l).forEach((o) => {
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
      let el = document.elementFromPoint(x, y);
      while (el?.shadowRoot?.elementFromPoint(x, y) && el.shadowRoot.elementFromPoint(x, y) !== el) el = el.shadowRoot.elementFromPoint(x, y);
      if (el && !el.closest('a, button, input, textarea, select, label, [role="listbox"], [role="option"], iframe')) return { x, y };
    }
  }
  return { x: 5, y: 5 };
}

// Finds everything on the page that shows an answer about gender, race, disability and so on,
// and tags it so the picture is taken with those parts blacked out. When unsure it covers more, not less.
export function tagPersonal({ source, values }) {
  const deep = (sel, root = document) => [...(root.shadowRoot ? deep(sel, root.shadowRoot) : []), ...[...root.querySelectorAll('*')].flatMap((e) => [...(e.matches(sel) ? [e] : []), ...(e.shadowRoot ? deep(sel, e.shadowRoot) : [])])];
  const up = (el) => el.assignedSlot || el.parentElement || el.getRootNode().host || null;
  const re = new RegExp(source, 'i');
  const known = new Set(values);
  const flat = (s) => (s || '').replace(/\s+/g, ' ').trim();
  const cover = (el) => {
    while (el.parentElement && el.parentElement !== document.body && el.getBoundingClientRect().height < 1) el = el.parentElement;
    el.setAttribute('data-opensubmit-private', '1');
  };
  deep('[data-opensubmit-private]').forEach((e) => e.removeAttribute('data-opensubmit-private'));
  for (const root of [document.body, ...deep('*').map((e) => e.shadowRoot).filter(Boolean)]) for (const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); walk.nextNode();) {
    const text = flat(walk.currentNode.nodeValue);
    const el = walk.currentNode.parentElement;
    if (!text || !el || el.closest('script, style, noscript, template')) continue;
    if (known.has(text)) cover(el);
    if (!re.test(text)) continue;
    const field = el.closest('[data-automation-id^="formField"], fieldset, .field, .form-field, .select, .application-question, .ashby-application-form-field-entry, [data-os-group], tr, li');
    if (field) { cover(field); continue; }
    if (text.length > 300) continue; // a long legal paragraph is not an answer
    let p = el;
    for (let q = el; q; q = up(q)) if (q.shadowRoot) { // in a web component the question and the answer are apart, so cover the smallest part that holds a box
      while (up(p) && !p.matches('input, select, textarea, button') && !deep('input, select, textarea, button', p).length) p = up(p);
      break;
    }
    if (p !== el) { cover(p); continue; }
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
