import { saveConfig } from '../store.js';
import { MODES, settings } from './documents.js';

export async function tailoringCommand(args, say, person) {
  const [a, b] = args;
  if (a in MODES) { saveConfig({ tailoring: a }); return say(`Tailoring is ${a}. ${MODES[a]}.`); }
  if (a === 'review' && b === 'on') { saveConfig({ tailoring_review: true }); return say('You see each tailored resume and cover letter before it is used.'); }
  if (a === 'review' && b === 'off') {
    // Like auto-submit: only a person can switch this off, not an AI running commands for them.
    if (!process.stdin.isTTY) { process.exitCode = 1; return say('Only you can switch this off. Run it yourself in a terminal.'); }
    const yes = await person((ask) => ask('Resumes and cover letters written by your AI will be used without you seeing them first. Type yes to go ahead: '));
    if (yes.trim().toLowerCase() !== 'yes') return say('Nothing changed.');
    saveConfig({ tailoring_review: false }); return say('Review is off. Every line is still checked, and the log keeps what was sent.');
  }
  const s = settings();
  say(`Tailoring is ${s.mode}, and you ${s.review ? 'see each one first' : 'do not review them'}.\n\n${Object.entries(MODES).map(([k, v]) => `opensubmit tailoring ${k.padEnd(12)} ${v}`).join('\n')}\nopensubmit tailoring review off   Use them without asking you first`);
}
