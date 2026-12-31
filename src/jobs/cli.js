// opensubmit search / find / jobs / add, for people who like a terminal or want a daily run with cron.
import { saveKey } from './extra.js';
import { loadSearch, saveSearch, SEARCH_EXAMPLE } from './search.js';
import { startSearch, stopSearch } from './find.js';
import { addLinks, addPasted, addPastedFile } from './links.js';
import { linkedinAlerts } from './alerts.js';
import { batchReport, finishJob, nextJob } from './batch.js';
import { jobKey, listApplications } from '../store.js';
import { listJobs } from './tools.js';

export async function jobsCli(cmd, args, say, ask) {
  const opt = (n) => { const i = args.indexOf(`--${n}`); return i < 0 ? undefined : args[i + 1]; };
  if (cmd === 'search') {
    const words = args.filter((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--')).join(' ').trim();
    if (words) {
      if (!ask) throw new Error('This asks you to check the search, so run it yourself in a terminal. Your AI can use save_search instead.');
      const { findModel } = await import('../local.js'); const { searchFromWords } = await import('./local.js');
      const r = await searchFromWords(await findModel({ model: opt('model'), url: opt('url') }), words);
      if (r.problems.length) return say(r.problems.join('\n'));
      for (const k of ['titles', 'places', 'remote', 'levels', 'min_salary', 'not_titles', 'not_companies', 'skip_if_says', 'skills']) if (r.search[k]?.length || typeof r.search[k] === 'number') say(`${k}: ${[].concat(r.search[k]).join(', ')}`);
      if (!r.search.places.length && r.search.remote !== 'only') say(`places: anywhere in ${r.search.countries.join(', ')}. Name a city or state to narrow it down.`);
      if (!/^(y|yes)$/i.test((await ask('\nSave this search? You can change any line later, for example with --places "Tulsa, OK; Broken Arrow, OK". [y/N] ')).trim())) return say('Not saved.');
      saveSearch(r.search); return say('Saved. "opensubmit find" looks for jobs, and "opensubmit judge" has your model read the best ones.');
    }
    const next = {};
    for (const [k, v] of Object.entries(SEARCH_EXAMPLE)) { const x = opt(k); if (x !== undefined) next[k] = Array.isArray(v) ? x.split(k === 'places' ? /\s*;\s*/ : /\s*[,;]\s*/).filter(Boolean) : x; }
    if (Object.keys(next).length) { const r = saveSearch(next); return say(r.saved ? 'Saved. "opensubmit alerts" lists the LinkedIn job alerts to turn on for it.' : r.problems.join('\n')); }
    return say(loadSearch() || 'No search yet. Try: opensubmit search --titles "Software Engineer" --places "New York; Pittsburgh, PA"');
  }
  if (cmd === 'find') {
    const run = startSearch({ minutes: Number(opt('minutes')) || Infinity, say: (r) => say(`${r.checked} boards checked, ${r.found} new jobs`) });
    process.once('SIGINT', () => { say('Stopping. The next search carries on from here.'); stopSearch(); });
    run.first.then(() => { say('\nThe best so far:'); showJobs(listJobs({ limit: 10 }).jobs, say); say('\nThe search goes on. To see the list at any time, run "opensubmit jobs" in another window.\n'); });
    const c = await run.done;
    say(`\nNew jobs: ${run.found}. Checked ${c.checked} of ${c.boards} boards, ${c.failed} failed, ${c.closed_boards} no longer exist, ${c.left} still to do.`);
    for (const s of c.sources) say(`  ${s.source.padEnd(26)} ${String(s.checked).padStart(6)} of ${s.boards}${s.failed ? `, ${s.failed} failed: ${s.why}` : ''}${s.partly_read ? `, ${s.partly_read} only partly read` : ''}${s.stopped ? `. ${s.stopped}` : ''}`);
    say('\nNot covered:'); for (const g of c.not_covered) say(`  ${g.source}: ${g.why}`);
    return process.exit(0); // a slow board may still hold a connection open
  }
  if (cmd === 'source') {
    const [name, off] = args;
    if (!['adzuna', 'usajobs'].includes(name)) return say('Two job searches need a free key in your own name:\n  opensubmit source adzuna    every kind of work in 19 countries. Get a key at https://developer.adzuna.com\n  opensubmit source usajobs   US government jobs. Get a key at https://developer.usajobs.gov\nAdd "off" to remove a key.');
    if (off === 'off') { saveKey(name, null); return say(`Removed. ${name} is not searched any more.`); }
    if (!ask) throw new Error('Only you can add a key. Run this yourself in a terminal.');
    const [a, b] = name === 'adzuna' ? ['app_id', 'app_key'] : ['email', 'key'];
    if (name === 'usajobs') say('USAJOBS wants the email you signed up with sent along with every search. It goes to USAJOBS only.');
    const v = { [a]: (await ask(`${a}: `)).trim(), [b]: (await ask(`${b}: `)).trim() };
    if (!v[a] || !v[b]) return say('Nothing saved.');
    saveKey(name, v); return say('Saved on this computer. The next search uses it.');
  }
  if (cmd === 'judge') {
    const { findModel } = await import('../local.js'); const { judgeLocally } = await import('./local.js');
    const n = await judgeLocally(await findModel({ model: opt('model'), url: opt('url') }), { limit: Number(opt('limit')) || 30, say });
    return say(n ? `\nRead ${n} jobs. "opensubmit jobs" shows the new order.` : 'Nothing new to judge. Run "opensubmit find" first.');
  }
  if (cmd === 'jobs') {
    const l = listJobs({ limit: Number(opt('limit')) || 25 });
    showJobs(l.jobs, say);
    return say(`${l.total} jobs fit. Batches take those at ${l.applies_from} or above.`);
  }
  if (cmd === 'alerts') {
    const nums = (x) => (x ? x.split(',').map(Number) : []);
    const r = linkedinAlerts({ turned_on: nums(opt('on')), turned_off: nums(opt('off')), ...(opt('most') ? { most: Math.max(1, Number(opt('most')) || 1) } : {}) });
    for (const a of r.alerts) say(`${a.on ? '[on] ' : '[  ] '}${a.n}. ${a.keywords}, ${a.place}${a.remote ? ', remote' : ''}${a.on ? '' : `\n        ${a.link}`}`);
    if (r.left_out) say(`\nLeft out to stay under LinkedIn's limit: ${r.left_out.join('; ')}`);
    if (r.no_longer_needed) say(`\nNot in your search any more, so you can delete these on LinkedIn: ${r.no_longer_needed.join('; ')}`);
    return say(`\n${r.how.map((x) => `- ${x}`).join('\n')}\n\n${r.limits}\nTo add a saved email: opensubmit add <file>\nAfter you turn some on, run: opensubmit alerts --on 1,2`);
  }
  if (cmd === 'add') return addCli(args, say, ask);
  if (cmd === 'batch') return args[0] === 'run' ? runLocally(opt, say, ask) : say(batchReport());
}

const showJobs = (jobs, say) => { for (const j of jobs) say(`${String(j.score).padStart(3)}  ${j.title}, ${j.company || 'company not stated'} (${j.place})\n     ${j.url}${j.open_yourself ? '\n     Open this one yourself.' : ''}`); };

// opensubmit add <links or a file>. For a LinkedIn link it asks which job it is, since it never opens LinkedIn.
async function addCli(args, say, ask) {
  let text = args.join('\n');
  if (!text && ask) { say('Paste your job links, one per line, then press Enter on an empty line.'); for (;;) { const l = (await ask('')).trim(); if (!l) break; text += `${l}\n`; } }
  if (!text) throw new Error('Give the links, or a file: opensubmit add <link> <link>, or opensubmit add <file>');
  const show = (r) => {
    if (r.queued === undefined) return say(r);
    say(`${r.queued} ${r.queued === 1 ? 'job is' : 'jobs are'} queued. "opensubmit batch run" applies to them first.`);
    for (const j of r.jobs) say(`  ${j.title}${j.company ? `, ${j.company}` : ''}\n    ${j.url}`);
    for (const j of r.closed || []) say(`Closed already: ${j.title} ${j.url}`);
    for (const j of r.already_started_or_sent || []) say(`Already ${j.state}: ${j.title} ${j.url}`);
    for (const j of r.refused || []) say(`Not taken, ${j.why}: ${j.url}`);
    for (const j of r.which_one || []) { say(`${j.company} has several openings called ${j.title}. Add the one you mean:`); for (const o of j.openings) say(`  ${o.place}: ${o.url}`); }
    for (const j of r.find_on_the_web || []) say(`Not found on a board OpenSubmit knows: ${j.title || 'the job'}${j.company ? ` at ${j.company}` : ''}. Look for it on the employer's own site and add that link. (${j.url})`);
    if (r.left_out) say(r.left_out);
  };
  const r = args.length === 1 && !/^https?:/i.test(args[0]) && !/linkedin\.com/i.test(args[0]) ? await addPastedFile(args[0]) : await addPasted(text); show(r);
  const known = [];
  for (const j of r.ask_the_user || []) {
    if (!ask) { say(`OpenSubmit can't open this one. Add the link from the employer's own site instead: ${j.url}`); continue; }
    say(`\nOpenSubmit can't open ${j.url}`);
    const title = j.title || (await ask('Its job title (Enter to skip): ')).trim(); const company = title && (j.company || (await ask('The company: ')).trim());
    if (title && company) known.push({ url: j.url, title, company });
  }
  if (known.length) show(await addLinks(known));
}

// The same batch, with a model on this computer. Submit still only happens inside applyLocally, behind the auto-submit switch.
async function runLocally(opt, say, ask) {
  const { applyLocally, findModel } = await import('../local.js'); const { judgeLocally } = await import('./local.js');
  // Pasted links need no judging, so they work without a saved search.
  if (loadSearch()) say('Reading the best jobs first, to see which ones really fit.');
  if (loadSearch()) await judgeLocally(await findModel({ model: opt('model'), url: opt('url') }), { limit: Number(opt('limit')) || 15, say });
  for (;;) {
    const n = await nextJob();
    if (!['apply', 'unfinished'].includes(n.state)) return say(n.message);
    say(`\n${n.job.title}, ${n.job.company}${n.job.score && !n.job.user_picked_it ? ` (match ${n.job.score}: ${n.job.why.join('; ')})` : ''}\n${n.job.url}`);
    const a = (await ask('Press Enter to apply, or type skip or stop: ')).trim().toLowerCase();
    if (a === 'stop') { finishJob({ id: n.job.id, result: 'again' }); return; }
    if (a === 'skip') { finishJob({ id: n.job.id, result: 'skipped' }); continue; }
    await applyLocally(n.job.url, { say, ask, model: opt('model'), url: opt('url') });
    const log = listApplications().find((r) => r.key === jobKey(n.job.url));
    finishJob({ id: n.job.id, result: !log ? 'closed' : log.status === 'ready' ? 'ready' : 'needs_user' });
  }
}
