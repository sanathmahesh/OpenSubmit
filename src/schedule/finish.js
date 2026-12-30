// Goes through the applications a run left for the person. Each one opens in Chrome and is filled again
// from the profile and from what the log says was answered last time, so only the open questions are left.
import { finishJob, batchStatus } from '../jobs/batch.js';
import { openQuestions, saveAnswers } from '../facts.js';
import { listApplications } from '../store.js';

export const waiting = () => batchStatus().queue.filter((q) => ['ready', 'needs_user'].includes(q.state)).sort((a, b) => b.at - a.at);

// Answers from last time, page by page. Facts from the profile are left out, because the profile may be newer.
export const earlier = (rec) => Object.fromEntries(Object.entries(rec?.pages || {}).map(([page, list]) => [page,
  Object.fromEntries(list.filter((f) => typeof f.answer === 'string' && f.answer && !f.answer.startsWith('[') && !['left blank', 'your profile'].includes(f.answered_by)).map((f) => [f.question, f.answer]))]));

export async function finish({ say, ask, harness }) {
  const open = openQuestions();
  if (open.length) say('Your AI needs these facts. Jobs that wait for them go on in the next run. Press Enter to leave one for later.');
  for (const q of open) { const a = await ask(`\n${q.question}\n(for ${q.for.join(', ')}) `); if (a.trim()) saveAnswers({ [q.id]: a }); }
  const list = waiting();
  if (!list.length) return say('Nothing is waiting for you.');
  const { applyLocally } = await import('../local.js'); const { Harness } = await import('../harness.js');
  say(`${list.length} waiting for you. For each one: check the form in Chrome, then press Submit there.`);
  for (const q of list) {
    say(`\n${q.title}, ${q.company}\n${q.url}${q.note ? `\nWhat it needs: ${q.note}` : ''}`);
    const a = (await ask('Press Enter to open it, or type skip, drop (never ask again) or stop: ')).trim().toLowerCase();
    if (a === 'stop') return;
    if (a === 'skip') continue;
    if (a === 'drop') { finishJob({ id: q.id, result: 'skipped', note: 'You dropped it.' }); continue; }
    const h = harness || new Harness();
    const find = () => listApplications().find((r) => r.key === q.key || (r.also || []).includes(q.key));
    try { await applyLocally(q.url, { say, ask, ai: false, earlier: earlier(find()), harness: h }); } catch (e) { say(`It could not be opened: ${e.message.split('\n')[0]}`); } finally { await h.close().catch(() => {}); }
    const s = finishJob({ id: q.id, result: find()?.status === 'ready' ? 'ready' : 'needs_user', note: q.note });
    say(s.state === 'submitted' ? 'Done.' : 'Still on your list.');
  }
}
