// What an AI can do with the tracker. server.js adds these to the rest.
import { z } from 'zod';
import { addApplication, list, setStatus } from './data.js';
import { showTracker } from './server.js';

export async function updateApplication({ application, status, note, user_said = false, title, company, applied_on }) {
  if (title) return user_said ? addApplication({ url: application, title, company, status, on: applied_on, by: 'your AI' }) : { saved: false, message: 'Only the user can say they applied somewhere else. Ask them, then call this again with user_said: true.' };
  if (status === undefined && note === undefined) return { saved: false, message: 'Give a status or a note.' };
  return setStatus(application, { status, note, user_said, by: 'your AI' });
}
export const applicationsForAi = () => list().map(({ since, ...a }) => ({ ...a, since: since && new Date(since).toISOString().slice(0, 10) }));

export function addTrackerTools(tool) {
  tool('update_application', 'Record what happened to an application, when the user tells you: applied, responded, assessment, interview, offer, hired, rejected, timeout (no reply) or discarded (they withdrew). "undo" goes back to what the log says. To add one the user sent without OpenSubmit, also give title.',
    { application: z.string().describe('the id from get_log, or the job link'), status: z.string().optional(), note: z.string().max(2000).optional().describe('replaces the old note'), user_said: z.boolean().optional().describe('true only if the user told you this in their own words'), title: z.string().optional(), company: z.string().optional(), applied_on: z.string().optional().describe('YYYY-MM-DD, only when adding one') }, updateApplication);
  tool('show_applications', 'Open a page in the user\'s own browser with every application, its status and what is waiting for them.', {}, async () => ((await showTracker())
    ? { state: 'opened', message: 'It is open in their browser, and works while this AI app is open.' } : { state: 'not_opened', message: 'The browser did not open. Ask the user to run "opensubmit tracker" in a terminal.' }));
}
