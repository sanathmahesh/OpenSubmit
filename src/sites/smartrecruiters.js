// SmartRecruiters: jobs.smartrecruiters.com
// Runs INSIDE the page before every scan. Only leaves notes on boxes; must stay self-contained.
// Every box is a web component (<spl-input> and so on), so its question often sits outside the part that holds the box.
export function adapt({ shown, note, star }) {
  const inside = (root) => [...root.querySelectorAll('*')].flatMap((e) => [e, ...(e.shadowRoot ? inside(e.shadowRoot) : [])]);
  const all = inside(document);
  if (/sorry, this job has expired/i.test(document.body.innerText)) note(document.documentElement, { osClosed: 1 });
  if (!all.some((e) => /^spl-/i.test(e.tagName))) return;

  const up = (el) => el.assignedSlot || el.parentElement || el.getRootNode().host || null;
  const near = (el, re) => { for (let p = up(el); p; p = up(p)) if (re.test(p.tagName)) return p; return null; };
  // The words a person sees, including the ones handed into a component from outside.
  const say = (n) => {
    if (n.nodeType === 3) return n.nodeValue;
    if (n.nodeType !== 1 || /^(style|script|template|svg|input|select|textarea)$/i.test(n.tagName)) return '';
    const kids = n.shadowRoot ? n.shadowRoot.childNodes : n.tagName === 'SLOT' && n.assignedNodes().length ? n.assignedNodes() : n.childNodes;
    return [...kids].map(say).join(' ');
  };
  const words = (n) => (n ? say(n).replace(/\s+/g, ' ').trim() : '');
  const headingBefore = (box) => {
    for (let p = box; p && !/^form$/i.test(p.tagName); p = p.parentElement) {
      for (let s = p.previousElementSibling; s; s = s.previousElementSibling) {
        if (/^(h[2-6]|label|legend)$/i.test(s.tagName)) return words(s);
        if (/^spl-/i.test(s.tagName)) return '';
      }
    }
    return '';
  };
  const question = (box) => box.getAttribute('label') || words(box.querySelector(':scope > [slot^="label"]')) || words(box.shadowRoot?.querySelector('label, legend')) || box.getAttribute('aria-label') || (box.id && words(box.getRootNode().querySelector(`label[for="${CSS.escape(box.id)}"]`))) || '';
  const must = (box, label) => (box.hasAttribute('required') || box.getAttribute('aria-required') === 'true' || star.test(label)) && 1;

  all.forEach((el) => {
    const tag = el.tagName;
    if (tag === 'BUTTON' && el.getAttribute('aria-haspopup') !== 'listbox') { if (el.querySelector('slot')) note(el, { osLabel: words(el) || undefined }); return; }
    if (tag === 'SPL-DROPZONE') {
      const input = inside(el.shadowRoot || el).concat(...el.querySelectorAll('input')).find((i) => i.type === 'file');
      const label = question(el) || headingBefore(el);
      const name = words(el).match(/[^\s/\\][^/\\]*?\.(pdf|docx?|txt|rtf)\b/i)?.[0];
      const o = { osLabel: label || undefined, osRequired: must(el, label), osValue: name };
      if (input) { note(el, { osKind: false, osLabel: false, osRequired: false, osValue: false }); note(input, o); } else note(el, name && shown(el) ? { ...o, osKind: 'file' } : { osKind: false });
      return;
    }
    if (!/^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(tag) || el.type === 'file' || el.type === 'hidden') return;
    const box = near(el, /^spl-(?!button|icon|dropzone)/i);
    if (!box) return;
    if (el.type === 'radio' || el.type === 'checkbox') {
      note(el, { osLabel: words(box) || question(box) || undefined, osRequired: must(box, '') });
      const g = near(box, /^spl-(radio|checkbox)-group$/i);
      if (g) { const q = question(g); note(g, { osGroup: 1, osLabel: q || undefined, osRequired: must(g, q) }); }
      return;
    }
    const label = question(box);
    note(el, { osLabel: label || undefined, osRequired: must(box, label) });
    if (el.getAttribute('role') === 'combobox') note(el, { osKind: shown(el) ? 'list' : false, osSkip: !shown(el) && 1, osValue: el.value });
    else if (tag === 'BUTTON') note(el, { osValue: /^(please )?(select|choose)\b/i.test(words(el)) ? '' : words(el) });
  });

  // Jobs and schools have no number on them. A question that comes round again starts the next one.
  all.filter((e) => /^h[2-5]$/i.test(e.tagName) && /^(work )?(experience|education)$/i.test(words(e))).forEach((h) => {
    let part = h.parentElement;
    const buttons = (p) => inside(p).filter((b) => b.tagName === 'BUTTON' && /^\+?\s*add\b/i.test(words(b)));
    while (part && !buttons(part).length) part = part.parentElement;
    if (!part || buttons(part).length > 1) return;
    const name = words(h); const times = {};
    note(buttons(part)[0], { osSection: name });
    inside(part).forEach((el) => {
      if (/^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(el.tagName) && el.dataset.osLabel && el !== buttons(part)[0]) {
        const n = times[el.dataset.osLabel] = (times[el.dataset.osLabel] || 0) + 1;
        note(el, { osSection: `${name} ${n}` });
      }
    });
  });
}
