// The two commands an AI uses to fit the resume to a job and write a cover letter.
import { z } from 'zod';
import { addResume, overview, setAlways } from './library.js';
import { coverLetter, tailorResume } from './documents.js';

const checked = z.boolean().optional().describe('true only after the user has seen show_user and said it is right');
export function addTailorTools(tool, h) {
  h.tailors = true;
  tool('tailor_resume', 'Fit the resume to the open job. Call it with nothing to get the job post and the resume lines with their ids, then again with your changes. Each reworded line is checked against its original, and nothing is used until the user has seen it, unless they switched that off.',
    { rewrites: z.record(z.string(), z.string()).optional(), first: z.array(z.string()).optional(), leave_out: z.array(z.string()).optional(), summary: z.array(z.object({ from: z.string(), text: z.string() })).optional(),
      resume: z.string().optional().describe('use another of the user\'s resumes for this job, by name'), user_said: z.boolean().optional().describe('true only if the user asked for that resume'),
      use_original: z.boolean().optional().describe('send the resume as it is, for this job'), user_checked: checked }, (a) => tailorResume(h, a));
  tool('resumes', 'The user\'s resumes, the folder to put more in, and which one this job uses. The best fit is picked for each job. add copies a file into the folder. always sets one for every job, or "best" to go back. Both only when the user asks.',
    { add: z.string().optional().describe('full path to a PDF, .docx or .txt'), always: z.string().optional(), user_said: z.boolean().optional().describe('true only if the user asked for this in their own words') }, async ({ add, always, user_said }) => {
      // Files in the folder go to employers without asking again, so a web page must not be able to talk an AI into adding one.
      if ((add || always) && !user_said) return { message: 'Nothing was changed. Ask the user first, then send it again with user_said.', ...(await overview(h.log)) };
      const done = [add && `Added ${await addResume(add)}.`, always && await setAlways(always)].filter(Boolean);
      return { ...(done.length ? { done: done.join(' ') } : {}), ...(await overview(h.log)) };
    });
  tool('cover_letter', 'Write a cover letter for the open job, only if its form takes one. Call it with nothing first.',
    { company: z.string().optional(), paragraphs: z.array(z.array(z.object({ from: z.string().optional(), text: z.string() }))).optional(), user_checked: checked }, (a) => coverLetter(h, a));
}
