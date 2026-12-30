// Ashby: jobs.ashbyhq.com
// Runs INSIDE the page before every scan. Only leaves notes on boxes; must stay self-contained.
export function adapt({ text, shown, note, fileName, star }) {
  // Ashby: "required" is only a style, and Yes/No is a pair of buttons over a hidden checkbox.
  document.querySelectorAll('.ashby-application-form-autofill-pane input, .ashby-application-form-autofill-input-root input').forEach((i) => note(i, { osSkip: 1 })); // it would fill boxes by itself
  document.querySelectorAll('.ashby-application-form-field-entry').forEach((q) => {
    const l = q.querySelector('.ashby-application-form-question-title, label, legend');
    const label = text(l);
    if (!label) return;
    const o = { osLabel: label, osRequired: (/(^|[\s_])required/i.test(l.className) || star.test(label)) && 1 };
    const yn = [...q.querySelectorAll('button')].filter((b) => /^(yes|no)$/i.test(text(b)));
    if (yn.length === 2 && yn[0].parentElement === yn[1].parentElement) {
      const on = yn.find((b) => /(^|[\s_])active/i.test(b.className) || b.getAttribute('aria-pressed') === 'true' || b.getAttribute('aria-checked') === 'true');
      note(yn[0].parentElement, { ...o, osKind: 'yesno', osValue: text(on) });
      yn[0].parentElement.querySelectorAll('input').forEach((i) => note(i, { osSkip: 1 }));
      return;
    }
    // A phone question can carry its own SMS and WhatsApp consent questions. Each is a separate choice.
    q.querySelectorAll('[class*="_consentRadioGroupItem_"]').forEach((c) => {
      note(c, { osGroup: 1, osLabel: `${label}: ${text(c.querySelector('[class*="_consentRadioGroupItemLabel_"]')) || 'consent'}`, osRequired: o.osRequired });
    });
    const boxes = [...q.querySelectorAll('input:not([type="hidden"]), textarea, select')].filter((b) => !b.closest('[class*="_consentRadioGroupItem_"]'));
    if (boxes.some((b) => b.type === 'radio') || boxes.filter((b) => b.type === 'checkbox').length > 1) { note(q, { osGroup: 1, ...o }); return; }
    boxes.forEach((b) => {
      if (b.type === 'checkbox') return;
      note(b, o);
      if (b.type === 'file') note(b, { osValue: fileName(q) || undefined });
      else if (b.getAttribute('role') === 'combobox') note(b, { osKind: 'list', osValue: b.value || [...q.querySelectorAll('[class*="multiValue"], [class*="_tag_"]')].map(text).join('; ') });
    });
  });
  if (/the job you requested was not found/i.test(document.body.innerText)) note(document.documentElement, { osClosed: 1 });
}
