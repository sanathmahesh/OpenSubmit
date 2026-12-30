// Workable (apply.workable.com). Runs INSIDE the page before every scan, so it must be self-contained.
// Fields sit in boxes marked data-ui, and a question's words are often not tied to its answers in a way the scanner knows.
export function adapt(t) {
  const { text, shown, note, fileName } = t;
  const form = document.querySelector('form[data-ui="application-form"], [data-ui="application-form"] form') || (/(^|\.)workable\.com$/.test(location.hostname) && document.querySelector('form'));
  if (!form) {
    const head = [...document.querySelectorAll('h1, h2, h3')].map(text).join(' | ');
    const here = /(^|\.)workable\.com$/.test(location.hostname) || document.querySelector('[data-ui]');
    if (here && /\b(job|position) (is )?(not available|no longer available|not found|has been closed)/i.test(head)) note(document.documentElement, { osClosed: 1 });
    return;
  }

  // The star can come before or after the question, and optional ones may say so.
  const plain = (s) => s.replace(/^[*✱]\s*/, '').replace(/\s*[*✱]\s*$/, '').replace(/\s*\(optional\)$/i, '').trim();
  const named = (el) => text((el.getAttribute('aria-labelledby') || '').split(/\s+/).filter(Boolean).map((i) => document.getElementById(i)).find((x) => x && text(x)));
  const says = (el) => named(el) || text(el.labels?.[0]) || '';
  const must = (raw, els) => (/^[*✱]|[*✱]$/.test(raw) || els.some((x) => x.required || x.getAttribute('aria-required') === 'true')) && 1;

  // "Import resume from" reads a resume and overwrites boxes by itself. It is not where the resume goes.
  const importer = [...form.querySelectorAll('[data-ui="autofill"], [data-ui="autofill-computer"], [data-ui="import-resume"]')];
  for (const b of form.querySelectorAll('input[type="file"]')) for (let p = b.parentElement; p && p !== form; p = p.parentElement) {
    if (p.querySelectorAll('input, textarea').length > 1) break;
    if (/^(import|autofill)\b.{0,40}\b(resume|cv|application|from)/i.test(text(p))) { importer.push(p); break; }
  }
  importer.forEach((box) => [box, ...box.querySelectorAll('input, button')].forEach((x) => note(x, { osSkip: 1 })));
  const skip = (el) => importer.some((b) => b.contains(el));

  // Uploads. The name of the box is followed by the words on its button, which change once a file is in.
  form.querySelectorAll('input[type="file"]').forEach((i) => {
    if (skip(i)) return;
    const raw = says(i); const zone = i.closest('[data-role="dropzone"]') || i.parentElement;
    if (!raw) return;
    const name = text(zone.querySelector('[data-id="filename"]')) || fileName(zone);
    note(i, { osLabel: plain(raw), osRequired: must(raw, [i]) || (i.dataset.osRequired && 1), osValue: name || undefined }); // it stops being required once a file is in
  });

  // Radios and checkboxes: the question is a separate line that only the group points to.
  form.querySelectorAll('fieldset, [role="radiogroup"], [role="group"]').forEach((g) => {
    const boxes = [...g.querySelectorAll('input[type="radio"], input[type="checkbox"]')];
    const kinds = new Set(boxes.map((b) => b.type));
    const names = new Set(boxes.map((b) => b.name));
    if (!boxes.length || kinds.size > 1 || g.querySelector('input:not([type="radio"]):not([type="checkbox"]):not([type="hidden"]), textarea, select')) return;
    if (kinds.has('radio') && names.size > 1) return; // two questions share this box
    const raw = named(g) || text(g.querySelector('legend')) || named(g.parentElement);
    if (!raw || !shown(g)) return;
    note(g, { osGroup: 1, osLabel: plain(raw), osRequired: must(raw, [g, ...boxes]) });
    boxes.forEach((b) => {
      // The drawn button around the real one is named "question + answer". Only the answer is wanted.
      const drawn = b.closest('[role="radio"], [role="checkbox"]'); const l = drawn ? text(drawn) : says(b);
      if (l) note(drawn || b, { osLabel: plain(l) });
    });
    // The question sits outside the group, so mark the box around both: a private answer is blacked out whole.
    const q = document.getElementById(g.getAttribute('aria-labelledby'));
    let around = g; while (q && around !== form && !around.contains(q)) around = around.parentElement;
    if (around !== g && around !== form && around.querySelectorAll('input:not([type="hidden"]), textarea, select').length === boxes.length) note(around, { osGroup: 1, osLabel: plain(raw) });
  });

  // Lists: a read-only box that opens on click. What was picked shows in the box itself.
  form.querySelectorAll('input[role="combobox"], button[aria-haspopup="listbox"]').forEach((c) => {
    if (skip(c)) return;
    const phone = c.closest('[data-ui="phone"]');
    const raw = phone ? 'Country code' : says(c);
    if (!raw || !shown(c)) return;
    const value = c.tagName === 'INPUT' ? c.value.trim() : text(c);
    note(c, { osKind: 'list', osLabel: plain(raw), osRequired: !phone && must(raw, [c]), osValue: /^(select|choose)\b/i.test(value) ? '' : value });
  });

  // The country in front of the phone number. Only its flag shows, so the name comes from the button's own label.
  form.querySelectorAll('.iti__selected-country').forEach((b) => {
    const now = (b.getAttribute('aria-label') || '').match(/selected (.+)$/i);
    if (shown(b)) note(b, { osKind: 'list', osLabel: 'Country code', osValue: now ? now[1] : b.title });
  });

  form.querySelectorAll('input, textarea, select').forEach((i) => {
    if (/^(radio|file|hidden|submit|button|password)$/.test(i.type) || i.dataset.osKind || (i.type === 'checkbox' && i.closest('[data-os-group]'))) return;
    const raw = says(i);
    if (raw) note(i, { osLabel: plain(raw), osRequired: must(raw, [i]) });
  });

  // Education and Experience: one entry at a time in a small editor, and nothing counts until its Save is pressed.
  // The section name says "not saved yet" so that nobody takes a filled editor for a finished one.
  form.querySelectorAll('[data-ui="education"], [data-ui="experience"]').forEach((s) => {
    const name = s.dataset.ui === 'education' ? 'Education' : 'Experience';
    const buttons = [...s.querySelectorAll('button')].filter(shown);
    const save = buttons.find((b) => /^(save|update)$/i.test(text(b)) && b.type === 'button');
    const editor = save?.closest('[data-ui="section-editor"], li') || (save && s);
    const cards = [...s.querySelectorAll('li')].filter((c) => shown(c));
    // A new entry opens above the saved ones, but it is still the next one to fill.
    const rows = editor ? [...cards.filter((c) => c !== editor && !c.contains(editor)), editor] : cards;
    rows.forEach((row, i) => {
      if (row !== editor) { note(row, { osKind: 'list', osLabel: 'Saved entry', osSection: `${name} ${i + 1}`, osValue: (row.innerText || '').split('\n').map((l) => l.trim()).filter((l) => l && !/^(edit|delete|remove)$/i.test(l)).join(', ') }); return; }
      note(row, { osKind: false, osValue: false });
      row.querySelectorAll('input, textarea, select, [role="checkbox"]').forEach((x) => note(x, { osSection: `${name} ${i + 1} (not saved yet)` }));
      note(save, { osSection: `${name} ${i + 1} (not saved yet)`, osSave: 1 });
    });
    buttons.forEach((b) => { if (/^\+?\s*add( another)?$/i.test(text(b))) note(b, { osSection: name, osLabel: b.disabled ? undefined : 'Add' }); });
  });
}
