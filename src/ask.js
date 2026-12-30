// Asks the person at the terminal. ask.hidden() is for passwords: nothing they type shows on the screen.
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';

export async function person(run) {
  let quiet = false;
  const output = new Writable({ write(chunk, enc, done) { if (!quiet) process.stdout.write(chunk, enc); done(); } });
  output.columns = process.stdout.columns;
  // No history, or the up arrow would bring a password back.
  const rl = createInterface({ input: process.stdin, output, terminal: Boolean(process.stdin.isTTY && process.stdout.isTTY), historySize: 0 });
  const ask = (q) => rl.question(q);
  ask.hidden = async (q) => {
    process.stdout.write(q); quiet = true;
    try { return await rl.question(''); } finally { quiet = false; process.stdout.write('\n'); }
  };
  try { return await run(ask); } finally { rl.close(); }
}
