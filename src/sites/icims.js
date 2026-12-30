// iCIMS: an older server-made form. Labels sit in a separate cell, required marks are pictures or
// loose text, and most lists are a link drawn over a hidden <select>.
// Class names are from memory, so each has a plainer fallback. Runs INSIDE the page: must stay self-contained.
export function adapt(t) {
  const ours = '[class*="iCIMS_"], [id^="icims_"], [name*="ProfileFields."]';
  if (!/(^|\.)icims\.com$/.test(location.hostname) && !document.querySelector(ours)) return;
  const ROW = '.iCIMS_TableRow, .iCIMS_FieldRow, tr';
  const LABEL = '.iCIMS_FieldLabel, .iCIMS_TableLabel, th, label, td';
  const MARK = '.iCIMS_RequiredField, img[alt*="required" i], img[title*="required" i], [class*="RequiredMark"]';
  const boxesIn = (el) => [...el.querySelectorAll('input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="image"]), select, textarea')];
  const strip = (s) => s.replace(/^\s*[*✱]\s*/, '').replace(/\s*(\(required\)|[*✱])\s*$/i, '').trim();
  const blank = (s) => !s || !s.value || /^\W*(make a selection|select|choose|month|day|year)\b/i.test(s.selectedOptions[0]?.text || '');

  // A hidden select and the link drawn over it, which is what the person clicks.
  const overlay = (sel) => {
    if (sel.tagName !== 'SELECT' || t.shown(sel)) return null;
    const near = [document.getElementById(`${sel.id}_icimsDropdown`), sel.nextElementSibling, sel.previousElementSibling];
    for (const n of near) {
      const a = n && (n.matches('a, button, [role="combobox"]') ? n : n.querySelector('a.dropdown-container, a, button, [role="combobox"]'));
      if (a && t.shown(a)) return a;
    }
    return null;
  };

  // Jobs and schools repeat, and nothing but their heading says which is which.
  const seen = {};
  document.querySelectorAll('.iCIMS_CollectionItem').forEach((item) => {
    const head = t.text(item.parentElement.querySelector('h2, h3, h4, legend, .iCIMS_CollectionHeader'));
    const name = /education|school/i.test(head) ? 'Education' : /experience|employment|work/i.test(head) ? 'Work Experience' : head;
    if (!name) return;
    seen[name] = (seen[name] || 0) + 1;
    boxesIn(item).forEach((b) => t.note(overlay(b) || b, { osSection: `${name} ${seen[name]}` }));
  });

  document.querySelectorAll(ROW).forEach((row) => {
    if (row.querySelector(ROW)) return; // a layout row around the real ones
    const boxes = boxesIn(row);
    if (!boxes.length) return;
    t.note(row, { osGroup: 1 }); // so a private answer is blacked out in pictures along with its question
    const cell = [...row.querySelectorAll(LABEL)].find((l) => t.text(l) && !l.querySelector('input, select, textarea'));
    const raw = t.text(cell); const label = strip(raw);
    const required = (t.star.test(raw) || /^\s*[*✱]|\(required\)$/i.test(raw) || [...row.querySelectorAll(MARK)].some(t.shown) || boxes.some((b) => b.required)) && 1;

    const ticks = boxes.filter((b) => b.type === 'radio' || b.type === 'checkbox');
    if (ticks.length && ticks.length === boxes.length) {
      const own = ticks[0].labels?.[0];
      if (ticks.length > 1 && label && cell !== own) t.note(row, { osGroup: 1, osLabel: label, osRequired: required });
      else if (ticks.length === 1) t.note(ticks[0], { osLabel: strip(t.text(own)) || label || undefined, osRequired: required });
      return;
    }
    if (!label) return;

    const parts = boxes.filter((b) => b.tagName === 'SELECT' && /(month|date|day|year)$/i.test(b.id || b.name));
    const isDate = parts.length > 1;
    boxes.forEach((b) => {
      if (b.type === 'radio' || b.type === 'checkbox' || b.type === 'password') return;
      const part = isDate && parts.includes(b) ? (b.id || b.name).match(/(month|date|day|year)$/i)[1].toLowerCase().replace('date', 'day') : '';
      // Two unlike boxes in one row, each with a label of its own: keep those.
      const own = strip(t.text(b.labels?.[0]));
      const o = { osLabel: part ? `${label} ${part}` : own || label, osRequired: required };
      if (b.tagName !== 'SELECT') { t.note(b, b.type === 'file' ? { ...o, osValue: b.files[0]?.name || t.fileName(row) || undefined } : o); return; }
      const value = blank(b) ? '' : t.text({ innerText: b.selectedOptions[0].text });
      const link = overlay(b);
      if (link) { t.note(link, { ...o, osKind: 'list', osValue: value }); t.note(b, { osSkip: 1 }); } else t.note(b, { ...o, osValue: value });
    });
  });
  // The little filter box inside an open list is not a question.
  document.querySelectorAll('.dropdown-search, .dropdown-search input').forEach((i) => t.note(i, { osSkip: 1 }));

  // Choosing a login name, or giving an email to be looked up, is the person's step.
  const onPage = (b) => { const r = b.getBoundingClientRect(); return r.right + scrollX > 0 && r.bottom + scrollY > 0; };
  const all = boxesIn(document).filter((b) => t.shown(b) && onPage(b));
  const secret = all.some((b) => b.type === 'password');
  if (secret) all.forEach((b) => { if (/(^|[._])(login|username)$/i.test(b.name || b.id)) t.note(b, { osSkip: 1 }); });
  const typed = all.filter((b) => b.type !== 'checkbox');
  const email = typed.length === 1 && /e-?mail/i.test(`${typed[0].type} ${typed[0].name} ${typed[0].id}`) && !document.querySelector('input[type="file"]');
  // Ticks beside it are consents for the same step, so they stay with the person too.
  if (email) all.forEach((b) => t.note(b, { osSkip: 1 }));
  t.note(document.documentElement, { osLogin: email && 1 }); // read by scanPage once it knows osLogin; until then the page is "unknown", never a form

  const apply = [...document.querySelectorAll('a, button')].some((a) => /^apply\b/i.test(t.text(a)));
  const gone = /(job|position|posting|requisition)[^.]{0,60}(is|are|has been) (no longer (available|active|open|posted|accepting)|closed|filled|removed)/i.test(document.body.innerText);
  t.note(document.documentElement, { osClosed: gone && !apply && !all.length && 1 });
}
