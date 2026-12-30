// The two commands an AI uses to fit the resume to a job and write a cover letter.
import { z } from 'zod';
import { coverLetter, tailorResume } from './documents.js';

const checked = z.boolean().optional().describe('true only after the user has seen show_user and said it is right');
export function addTailorTools(tool, h) {
  h.tailors = true;
  tool('tailor_resume', 'Fit the resume to the open job. Call it with nothing to get the job post and the resume lines with their ids, then again with your changes. Each reworded line is checked against its original, and nothing is used until the user has seen it, unless they switched that off.',
    { rewrites: z.record(z.string(), z.string()).optional(), first: z.array(z.string()).optional(), leave_out: z.array(z.string()).optional(), summary: z.array(z.object({ from: z.string(), text: z.string() })).optional(),
      use_original: z.boolean().optional().describe('send the resume as it is, for this job'), user_checked: checked }, (a) => tailorResume(h, a));
  tool('cover_letter', 'Write a cover letter for the open job, only if its form takes one. Call it with nothing first.',
    { company: z.string().optional(), paragraphs: z.array(z.array(z.object({ from: z.string().optional(), text: z.string() }))).optional(), user_checked: checked }, (a) => coverLetter(h, a));
}
