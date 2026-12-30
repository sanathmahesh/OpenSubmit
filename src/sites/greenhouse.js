// Greenhouse: job-boards.greenhouse.io, and forms shown inside a company's own page.
// Runs INSIDE the page before every scan. Only leaves notes on boxes; must stay self-contained.
export function adapt({ text, shown, note, fileName, star }) {
  // The phone country shows only a flag and "+1" once picked, and the US shares +1 with Canada and others.
  document.querySelectorAll('.select__control .iti__flag').forEach((flag) => {
    const code = [...flag.classList].map((c) => c.match(/^iti__([a-z]{2})$/)?.[1]).find(Boolean);
    const input = flag.closest('.select__control').querySelector('input[data-os-kind]');
    if (!code || !input || !flag.closest('.select__single-value')) return;
    const name = new Intl.DisplayNames(['en'], { type: 'region' }).of(code.toUpperCase());
    note(input, { osValue: `${name} ${text(flag.parentElement)}` });
  });
  document.querySelectorAll('.helper-text--error').forEach((e) => note(e, { osError: 1 }));
  // Greenhouse: uploads are all called "Attach", and the box disappears once a file is in.
  document.querySelectorAll('.file-upload').forEach((g) => {
    const label = text(document.getElementById(g.getAttribute('aria-labelledby')) || g.querySelector('.upload-label, .label'));
    const input = g.querySelector('input[type="file"]');
    if (!label || !shown(g)) return;
    const o = { osLabel: label, osRequired: (star.test(label) || g.getAttribute('aria-required') === 'true') && 1 };
    if (input) { note(g, { osKind: false }); note(input, { ...o, osValue: '' }); } // still here means the upload has not worked, whatever the box itself says
    else note(g, { ...o, osKind: 'file', osValue: fileName(g) });
  });
  // Greenhouse: school and job rows are only numbered in their ids.
  document.querySelectorAll('input[id], select[id]').forEach((i) => {
    const e = i.id.match(/^(?:school|degree|discipline|start-(?:month|year)|end-(?:month|year))--(\d+)$/);
    const w = i.id.match(/^(?:company-name|title|start-date-(?:month|year)|end-date-(?:month|year)|current-role)-(\d+)(?:_\d+)?$/);
    if (e || w) note(i, { osSection: `${e ? 'Education' : 'Employment'} ${+(e || w)[1] + 1}` });
  });
  document.querySelectorAll('button').forEach((b) => {
    if (!/^add another$/i.test(text(b))) return;
    for (let p = b.parentElement; p && p !== document.body; p = p.parentElement) {
      const edu = p.querySelector('[id^="school--"]'); const job = p.querySelector('[id^="company-name-"]');
      if (edu && job) break;
      if (edu || job) { note(b, { osSection: edu ? 'Education' : 'Employment' }); break; }
    }
  });
  if ((/greenhouse\.io$/.test(location.hostname) && /[?&]error=true/.test(location.search)) || /the job you are looking for is no longer open/i.test(document.body.innerText)) note(document.documentElement, { osClosed: 1 });
}
