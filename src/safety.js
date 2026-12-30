// Keeps the browser and the job link safe: which links may open, and who can read the saved logins.
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import { home } from './store.js';

// The tests use fake pages on this computer. A real job link never points here.
const testing = () => process.env.OPENSUBMIT_HEADLESS === '1';
const KNOWN = ['myworkdayjobs.com', 'myworkdaysite.com', 'myworkday.com', 'workday.com', 'greenhouse.io', 'lever.co', 'ashbyhq.com', 'icims.com', 'smartrecruiters.com', 'workable.com', 'linkedin.com', 'taleo.net'];
const NAMES = ['myworkday', 'greenhouse-io', 'ashbyhq', 'smartrecruiters', 'icims'];
const SIGN_IN_SITES = ['accounts.google.com', 'appleid.apple.com', 'login.microsoftonline.com', 'login.live.com', 'www.linkedin.com', 'linkedin.com'];

// The part of the address someone had to buy: "adobe.wd5.myworkdayjobs.com" gives "myworkdayjobs.com".
export const owner = (host) => {
  const p = host.toLowerCase().replace(/\.$/, '').split('.');
  return p.slice(p.at(-1).length === 2 && /^(co|com|org|net|gov|ac|edu)$/.test(p.at(-2)) ? -3 : -2).join('.');
};
const lookalike = (host) => {
  const o = owner(host);
  if (KNOWN.includes(o)) return null;
  return KNOWN.find((k) => `${host}.`.includes(`${k}.`) && `.${host}`.includes(`.${k}.`)) || (NAMES.some((n) => o.includes(n)) ? 'a known job site' : null);
};

export const isJobSite = (host) => KNOWN.includes(owner(host));
// These limit or ban accounts that use tools like this.
export const neverOpen = (url) => /(^|\.)(linkedin|indeed|glassdoor|ziprecruiter)\.[a-z.]+$/i.test(new URL(url).hostname);

// Returns the address to open, or why not. Old http links are opened as https.
export function checkLink(link) {
  let u;
  try { u = new URL(link); } catch { return { why: 'that is not a web address' }; }
  const host = u.hostname.toLowerCase().replace(/\.$/, '');
  if (testing() && host === '127.0.0.1') return { url: u.href };
  if (!/^https?:$/.test(u.protocol)) return { why: 'only https links can be opened' };
  if (u.username || u.password) return { why: 'the link has a user name or password hidden in it, which is a common trick' };
  if (net.isIP(host.replace(/^\[|\]$/g, '')) || !host.includes('.') || /\.(local|localhost|internal|lan|home|arpa)$/.test(host)) return { why: 'the link points at a computer or a private network, not a job site' };
  const like = lookalike(host);
  if (like) return { why: `the address ${host} is made to look like ${like}, but it is a different site` };
  u.protocol = 'https:';
  return { url: u.href };
}

// Job links sometimes carry a login token. Those parts never reach the log.
export function cleanUrl(link) {
  const u = new URL(link);
  u.username = ''; u.password = '';
  for (const k of [...u.searchParams.keys()]) if (/token|secret|passw|session|^(auth|code|otp|ticket|sid|jwt|sig|signature)$/i.test(k)) u.searchParams.delete(k);
  if (/token|code=|jwt|session/i.test(u.hash)) u.hash = '';
  return u.href;
}

// Anything about a sign-in page's address the person should know before typing a password there.
export function signInWarning(pageUrl, jobUrl) {
  const p = checkLink(pageUrl);
  if (!p.url) return `Do not sign in: ${p.why}.`;
  const u = new URL(pageUrl);
  if (u.protocol !== 'https:' && !testing()) return 'Do not sign in: this page is not encrypted (http).';
  if (jobUrl && owner(u.hostname) !== owner(new URL(jobUrl).hostname) && !SIGN_IN_SITES.includes(u.hostname)) return `This sign-in page is on ${u.hostname}, not the site the job link was on. Check the address before signing in.`;
  return null;
}

// The Chrome profile holds live logins, so only this user may read it, and Chrome never offers to save a password in it.
export function lockBrowserFolder() {
  const dir = path.join(home(), 'browser');
  for (const d of [home(), dir]) {
    fs.mkdirSync(d, { recursive: true, mode: 0o700 });
    const s = fs.lstatSync(d);
    if (d === dir && s.isSymbolicLink()) throw new Error(`${d} is a link to somewhere else. Remove it, because this folder holds your logins.`);
    if (process.getuid && fs.statSync(d).uid !== process.getuid()) throw new Error(`${d} belongs to another user of this computer, so it is not safe for your logins.`);
    if (process.platform !== 'win32') fs.chmodSync(d, 0o700);
  }
  const file = path.join(dir, 'Default', 'Preferences');
  let prefs = {};
  try { prefs = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { if (e.code !== 'ENOENT') return dir; }
  prefs.credentials_enable_service = false;
  prefs.credentials_enable_autosignin = false;
  prefs.net = { ...prefs.net, network_prediction_options: 2 }; // no connections to pages nobody opened
  prefs.profile = { ...prefs.profile, password_manager_enabled: false };
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, JSON.stringify(prefs), { mode: 0o600 });
  return dir;
}

export function launchOptions() {
  return {
    // Playwright normally turns both of these off. Without them, saved logins are locked with a key anyone can look up,
    // and a bad page has one wall less to get through. Chrome's sandbox can't run as root, which only happens in containers.
    ignoreDefaultArgs: ['--password-store=basic', '--use-mock-keychain'],
    chromiumSandbox: !(process.platform === 'linux' && process.getuid?.() === 0) && !(testing() && process.env.OPENSUBMIT_NO_SANDBOX === '1'),
  };
}
