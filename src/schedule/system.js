// Puts the daily run into the computer's own scheduler: launchd on a Mac, systemd or cron on Linux, Task Scheduler on Windows.
// All of them only start "opensubmit run --scheduled". Whether a run is due is decided there.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { home } from '../store.js';
import { DAYS } from './times.js';

const LABEL = 'com.opensubmit.daily';
const TASK = 'OpenSubmit daily run';
const MARK = '# opensubmit daily run';
const call = (exe, args, input) => { const r = spawnSync(exe, args, { encoding: 'utf8', input, timeout: 30000, windowsHide: true }); return { ok: r.status === 0, out: `${r.stdout || ''}${r.stderr || ''}${r.error?.message || ''}`.trim() }; };
const must = (r, what) => { if (!r.ok) throw new Error(`${what}: ${r.out.split('\n')[0] || 'no reason given'}`); return r; };
const xml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export const launcher = () => path.join(home(), process.platform === 'win32' ? 'opensubmit.cmd' : 'opensubmit');
export const logFile = () => path.join(home(), 'schedule.log');
// The scheduler doesn't know about a folder chosen with OPENSUBMIT_HOME, so it is passed along.
const command = () => [launcher(), 'run', '--scheduled', ...(process.env.OPENSUBMIT_HOME ? ['--home', home()] : [])];

const plistFile = () => path.join(os.homedir(), 'Library', 'LaunchAgents', `${LABEL}.plist`);
export function plist({ time, days }, cmd = command()) {
  const [h, m] = time.split(':').map(Number);
  const at = (d) => `<dict>${d === undefined ? '' : `<key>Weekday</key><integer>${d}</integer>`}<key>Hour</key><integer>${h}</integer><key>Minute</key><integer>${m}</integer></dict>`;
  // Aqua: only while the person is logged in, because Chrome needs a screen and the AI's sign-in is in their keychain.
  // RunAtLoad: launchd forgets a run that was missed while the Mac was off, so it also looks at every login.
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>${LABEL}</string>
<key>ProgramArguments</key><array>${cmd.map((c) => `<string>${xml(c)}</string>`).join('')}</array>
<key>StartCalendarInterval</key><array>${days.length === 7 ? at() : days.map(at).join('')}</array>
<key>RunAtLoad</key><true/>
<key>LimitLoadToSessionType</key><string>Aqua</string>
<key>StandardOutPath</key><string>${xml(logFile())}</string>
<key>StandardErrorPath</key><string>${xml(logFile())}</string>
</dict></plist>
`;
}
const mac = {
  add(plan) {
    fs.mkdirSync(path.dirname(plistFile()), { recursive: true });
    this.remove();
    fs.writeFileSync(plistFile(), plist(plan));
    must(call('launchctl', ['bootstrap', `gui/${process.getuid()}`, plistFile()]), 'launchd would not take the schedule');
    return 'launchd';
  },
  remove() { call('launchctl', ['bootout', `gui/${process.getuid()}/${LABEL}`]); fs.rmSync(plistFile(), { force: true }); },
  exists: () => call('launchctl', ['print', `gui/${process.getuid()}/${LABEL}`]).ok,
  start: () => call('launchctl', ['kickstart', `gui/${process.getuid()}/${LABEL}`]).ok,
};

const unitDir = () => path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'systemd', 'user');
const unit = (ext) => path.join(unitDir(), `opensubmit.${ext}`);
export function units({ time, days }, cmd = command()) {
  const q = (s) => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/%/g, '%%').replace(/\$/g, '$$$$')}"`;
  const on = days.length === 7 ? '' : `${days.map((d) => DAYS[d][0].toUpperCase() + DAYS[d].slice(1)).join(',')} `;
  return {
    service: `[Unit]\nDescription=OpenSubmit daily run\n\n[Service]\nType=oneshot\nExecStart=${cmd.map(q).join(' ')}\n`,
    timer: `[Unit]\nDescription=OpenSubmit daily run\n\n[Timer]\nOnCalendar=${on}*-*-* ${time}:00\nPersistent=true\n\n[Install]\nWantedBy=timers.target\n`,
  };
}
const userctl = (...a) => call('systemctl', ['--user', ...a]);
const sh = (s) => `'${s.replace(/'/g, `'\\''`)}'`;
const cronLines = () => call('crontab', ['-l']);
// cron forgets what it missed, so it looks every 15 minutes and "run --scheduled" ends at once unless a run is due.
export const cronLine = (cmd = command()) => `*/15 * * * * ${cmd.map(sh).join(' ').replace(/%/g, '\\%')} >> ${sh(logFile()).replace(/%/g, '\\%')} 2>&1 ${MARK}`;
const linux = {
  add(plan) {
    this.remove();
    if (userctl('show-environment').ok) {
      const u = units(plan); fs.mkdirSync(unitDir(), { recursive: true });
      for (const k of ['service', 'timer']) fs.writeFileSync(unit(k), u[k]);
      must(userctl('daemon-reload'), 'systemd would not read the schedule');
      must(userctl('enable', '--now', 'opensubmit.timer'), 'systemd would not take the schedule');
      return 'systemd';
    }
    const old = cronLines();
    if (!old.ok && !/no crontab/i.test(old.out)) throw new Error('This computer has neither systemd nor cron for your user, so nothing can start the run. Start it yourself with "opensubmit run".');
    must(call('crontab', ['-'], `${old.ok ? `${old.out}\n` : ''}${cronLine()}\n`), 'cron would not take the schedule');
    return 'cron';
  },
  remove() {
    if (fs.existsSync(unit('timer'))) { userctl('disable', '--now', 'opensubmit.timer'); for (const k of ['service', 'timer']) fs.rmSync(unit(k), { force: true }); userctl('daemon-reload'); }
    const c = cronLines();
    if (c.ok && c.out.includes(MARK)) must(call('crontab', ['-'], c.out.split('\n').filter((l) => !l.includes(MARK)).map((l) => `${l}\n`).join('')), 'cron would not change');
  },
  exists: () => (fs.existsSync(unit('timer')) ? userctl('is-enabled', 'opensubmit.timer').ok : cronLines().out.includes(MARK)),
  start: () => fs.existsSync(unit('timer')) && userctl('start', '--no-block', 'opensubmit.service').ok,
};

const FULL = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export function taskXml({ time, days }, cmd = command(), user = `${process.env.USERDOMAIN}\\${process.env.USERNAME}`) {
  const when = days.length === 7 ? '<ScheduleByDay><DaysInterval>1</DaysInterval></ScheduleByDay>'
    : `<ScheduleByWeek><WeeksInterval>1</WeeksInterval><DaysOfWeek>${days.map((d) => `<${FULL[d]}/>`).join('')}</DaysOfWeek></ScheduleByWeek>`;
  // InteractiveToken: only while the person is logged in, and no password is stored. StartWhenAvailable: catch up after sleep.
  return `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
<Triggers><CalendarTrigger><StartBoundary>2026-01-01T${time}:00</StartBoundary><Enabled>true</Enabled>${when}</CalendarTrigger></Triggers>
<Principals><Principal id="Author"><UserId>${xml(user)}</UserId><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal></Principals>
<Settings><MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy><DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries><StopIfGoingOnBatteries>false</StopIfGoingOnBatteries><StartWhenAvailable>true</StartWhenAvailable><ExecutionTimeLimit>PT8H</ExecutionTimeLimit><Enabled>true</Enabled></Settings>
<Actions Context="Author"><Exec><Command>${xml(`"${cmd[0]}"`)}</Command><Arguments>${xml(cmd.slice(1).map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(' '))}</Arguments></Exec></Actions>
</Task>`;
}
const windows = {
  add(plan) {
    const f = path.join(home(), 'schedule.xml');
    fs.writeFileSync(f, `\ufeff${taskXml(plan)}`, 'utf16le');
    try { must(call('schtasks', ['/create', '/tn', TASK, '/xml', f, '/f']), 'Task Scheduler would not take the schedule'); } finally { fs.rmSync(f, { force: true }); }
    return 'Task Scheduler';
  },
  remove() { if (this.exists()) must(call('schtasks', ['/delete', '/tn', TASK, '/f']), 'Task Scheduler would not remove the schedule'); },
  exists: () => call('schtasks', ['/query', '/tn', TASK]).ok,
  start: () => call('schtasks', ['/run', '/tn', TASK]).ok,
};

export const system = () => ({ darwin: mac, win32: windows })[process.platform] || linux;

// A small message in the corner of the screen. If it can't be shown, "opensubmit summary" has the same words.
export function notify(text) {
  const t = text.replace(/[\r\n]+/g, ' ');
  if (process.platform === 'darwin') return call('osascript', ['-e', 'on run a', '-e', 'display notification (item 1 of a) with title "OpenSubmit"', '-e', 'end run', t]).ok;
  if (process.platform !== 'win32') return call('notify-send', ['--', 'OpenSubmit', t]).ok;
  return call('powershell', ['-NoProfile', '-Command', `Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $n = New-Object System.Windows.Forms.NotifyIcon; $n.Icon = [System.Drawing.SystemIcons]::Information; $n.Visible = $true; $n.ShowBalloonTip(8000, 'OpenSubmit', '${t.replace(/['\u2018-\u201b]/g, "''")}', 'Info'); Start-Sleep 8; $n.Dispose()`]).ok;
}
