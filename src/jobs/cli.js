// opensubmit search / find / jobs / add, for people who like a terminal or want a daily run with cron.
import fs from 'node:fs';
import { loadSearch, saveSearch, SEARCH_EXAMPLE } from './search.js';
import { addFromText, startSearch, stopSearch } from './find.js';
import { batchReport } from './batch.js';
import { listJobs } from './tools.js';

export const JOBS_HELP = `opensubmit search             show or change what you're looking for: --titles "Data Analyst, BI Analyst" --places "Boston, MA; New York" --daily_cap 5
opensubmit find               look through every job board (--minutes 20 to stop early; it carries on next time)
opensubmit jobs               the best matches so far (--limit 50)
opensubmit add <file>         add jobs from a saved LinkedIn alert email or a list of links
opensubmit batch              what was applied to today, and what is waiting for you`;

export async function jobsCli(cmd, args, say) {
  const opt = (n) => { const i = args.indexOf(`--${n}`); return i < 0 ? undefined : args[i + 1]; };
  if (cmd === 'search') {
    const next = {};
    for (const [k, v] of Object.entries(SEARCH_EXAMPLE)) { const x = opt(k); if (x !== undefined) next[k] = Array.isArray(v) ? x.split(k === 'places' ? /\s*;\s*/ : /\s*[,;]\s*/).filter(Boolean) : x; }
    if (Object.keys(next).length) { const r = saveSearch(next); return say(r.saved ? 'Saved.' : r.problems.join('\n')); }
    return say(loadSearch() || 'No search yet. Try: opensubmit search --titles "Software Engineer" --places "New York; Pittsburgh, PA"');
  }
  if (cmd === 'find') {
    const run = startSearch({ minutes: Number(opt('minutes')) || Infinity, say: (r) => say(`${r.checked} boards checked, ${r.found} new jobs`) });
    process.once('SIGINT', () => { say('Stopping. The next search carries on from here.'); stopSearch(); });
    const c = await run.done;
    say(`\nNew jobs: ${run.found}. Checked ${c.checked} of ${c.boards} boards, ${c.failed} failed, ${c.closed_boards} no longer exist, ${c.left} still to do.`);
    for (const s of c.sources) say(`  ${s.source.padEnd(26)} ${String(s.checked).padStart(6)} of ${s.boards}${s.failed ? `, ${s.failed} failed: ${s.why}` : ''}${s.partly_read ? `, ${s.partly_read} only partly read` : ''}${s.stopped ? `. ${s.stopped}` : ''}`);
    say('\nNot covered:'); for (const g of c.not_covered) say(`  ${g.source}: ${g.why}`);
    return process.exit(0); // a slow board may still hold a connection open
  }
  if (cmd === 'jobs') {
    const l = listJobs({ limit: Number(opt('limit')) || 25 });
    for (const j of l.jobs) say(`${String(j.score).padStart(3)}  ${j.title}, ${j.company || 'company not stated'} (${j.place})\n     ${j.url}${j.open_yourself ? '\n     Open this one yourself.' : ''}`);
    return say(`${l.total} jobs fit. Batches take those at ${l.match_threshold} or above.`);
  }
  if (cmd === 'add') return say(await addFromText(fs.readFileSync(args[0], 'utf8')));
  if (cmd === 'batch') return say(batchReport());
}
