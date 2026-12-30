// When a scheduled run is due. Worked out here, not left to the computer's scheduler, because each of those
// treats a computer that was asleep or switched off differently.
export const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const WEEKDAYS = [1, 2, 3, 4, 5];

export function parseTime(text) {
  const m = String(text ?? '').trim().match(/^(\d{1,2})(?::(\d\d))?\s*(am|pm)?$/i);
  if (!m || (!m[2] && !m[3])) return null;
  let h = Number(m[1]); const min = Number(m[2] || 0);
  if (m[3]) { if (h < 1 || h > 12) return null; h = (h % 12) + (/pm/i.test(m[3]) ? 12 : 0); }
  return h < 24 && min < 60 ? `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}` : null;
}
export function parseDays(text) {
  if (!text || /^(every ?day|daily|all)$/i.test(text)) return [0, 1, 2, 3, 4, 5, 6];
  if (/^weekdays$/i.test(text)) return WEEKDAYS;
  const d = String(text).split(/[\s,]+/).filter(Boolean).map((x) => DAYS.indexOf(x.slice(0, 3).toLowerCase()));
  return d.length && !d.includes(-1) ? [...new Set(d)].sort() : null;
}
export const sayDays = (d) => (d.length === 7 ? 'every day' : d.join() === WEEKDAYS.join() ? 'on weekdays' : `on ${d.map((x) => DAYS[x][0].toUpperCase() + DAYS[x].slice(1)).join(', ')}`);

export const dayOf = (t) => new Date(t).toLocaleDateString('en-CA'); // the person's own day, not UTC
// Due once a day, from the chosen time until midnight, so a computer that was off at 8:00 catches up when it's back.
// since is when the schedule was set: setting 8:00 at noon must not start a run at noon.
export function isDue(plan, runs, now = Date.now()) {
  const d = new Date(now); const [h, m] = plan.time.split(':').map(Number);
  const at = new Date(d); at.setHours(h, m, 0, 0);
  return plan.days.includes(d.getDay()) && now >= at.getTime() && at.getTime() >= plan.since
    && !runs.some((r) => r.scheduled && dayOf(r.started) === dayOf(now));
}
