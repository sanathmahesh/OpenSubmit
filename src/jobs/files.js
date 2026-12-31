// Small, safe file helpers for the job list. Everything stays in the person's own OpenSubmit folder.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { home, patient } from '../store.js';

export const at = (name) => path.join(home(), 'jobs', name);
export const read = (name, fallback) => {
  try { return JSON.parse(fs.readFileSync(at(name), 'utf8')); } catch (e) { if (e.code === 'ENOENT') return fallback; throw new Error(`Could not read ${at(name)}: ${e.message}`); }
};
// Written next to the old file and then swapped in, so a crash never leaves half a file.
export const write = (name, value) => {
  fs.mkdirSync(path.dirname(at(name)), { recursive: true, mode: 0o700 });
  const tmp = `${at(name)}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value), { mode: 0o600 });
  patient(() => fs.renameSync(tmp, at(name)));
};

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
// Only one search or pick runs at a time, even with two AIs open. Returns a function that lets go, or null if it is taken.
export const lock = (name) => {
  const file = at(`${name}.lock`);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  for (let i = 0; i < 2; i++) {
    try {
      patient(() => fs.writeFileSync(file, String(process.pid), { flag: 'wx', mode: 0o600 }));
      return () => patient(() => fs.rmSync(file, { force: true }));
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      let pid = 0; let made; try { made = fs.statSync(file).mtimeMs; pid = Number(fs.readFileSync(file, 'utf8')); } catch { continue; /* it was just let go */ }
      // A lock from before the computer restarted is dead, even if its number now belongs to another program.
      const old = made < Date.now() - os.uptime() * 1000 - 60000;
      // For a moment after it is made, a lock has no number in it yet.
      if (!old && (pid ? alive(pid) : Date.now() - made < 5000)) return null;
      patient(() => fs.rmSync(file, { force: true }));
    }
  }
  return null;
};
// Read, change and write in one go.
export const change = (name, fallback, fn) => {
  for (let i = 0; ; i++) {
    const free = lock(name);
    if (free) { try { const v = read(name, fallback); const out = fn(v); write(name, v); return out; } finally { free(); } }
    if (i > 100) throw new Error(`${at(name)} is busy. Try again.`);
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
  }
};
