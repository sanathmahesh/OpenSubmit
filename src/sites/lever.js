// Lever: jobs.lever.co
// Runs INSIDE the page before every scan. Only leaves notes on boxes; must stay self-contained.
export function adapt({ text, shown, note, fileName, star }) {
  // Lever: the question is a plain div beside the box, not a label.
  document.querySelectorAll('.application-question').forEach((q) => {
    const l = q.querySelector('.application-label');
    const label = text(l?.querySelector('.text') || l);
    if (!label) return;
    const required = (star.test(label) || Boolean(q.querySelector('.required-field, [required]'))) && 1;
    const boxes = [...q.querySelectorAll('input:not([type="hidden"]), textarea, select')];
    if (boxes.some((b) => b.type === 'radio') || boxes.filter((b) => b.type === 'checkbox').length > 1) note(q, { osGroup: 1, osLabel: label, osRequired: required });
    boxes.forEach((b) => {
      if (b.type === 'radio' || b.type === 'checkbox') return;
      note(b, { osLabel: label, osRequired: required });
      if (b.type === 'file') note(b, { osValue: text(q.querySelector('.filename')) || undefined });
      if (b.id === 'location-input' || b.classList.contains('location-input')) note(b, { osKind: 'list', osValue: q.querySelector('input[name="selectedLocation"]')?.value ? b.value : '' });
    });
  });
  if (/the job posting you.re looking for might have closed/i.test(document.body.innerText)) note(document.documentElement, { osClosed: 1 });
}
