// Sign-in: it makes and uses accounts by itself, and a password never gets out.
import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { start } from './fake-workday.js';
import { fakeCompanies } from './fake-signin.js';

const HOME = process.env.OPENSUBMIT_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'opensubmit-signin-'));
process.env.OPENSUBMIT_HEADLESS = '1';
const { Harness } = await import('../src/harness.js');
const { accountSite, makePassword } = await import('../src/accounts.js');
const { checkLink, cleanUrl, signInWarning } = await import('../src/safety.js');
const store = await import('../src/store.js');

const kept = new Map(); // stands in for the computer's keychain
const vault = { get: async (s) => kept.get(s) ?? null, set: async (s, p) => { kept.set(s, p); }, remove: async (s) => { kept.delete(s); } };
const EMAIL = 'asha@example.com';
let h; let fake; let local; let n = 0; const heard = [];
const host = () => `acme${++n}.wd5.myworkdayjobs.com`;
const job = (at) => `https://${at}/en-US/careers/job/Pittsburgh/Test-Engineer_R${n}`;
const open = async (at) => { const v = await h.open(job(at)); heard.push(JSON.stringify(v)); return v; };
const files = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((f) => (f.name === 'browser' ? [] : f.isDirectory() ? files(path.join(dir, f.name)) : [path.join(dir, f.name)]));

before(async () => {
  local = await start();
  store.saveProfile({ first_name: 'Asha', last_name: 'Rao', email: EMAIL });
  h = new Harness({ vault }); await h.browser(); fake = await fakeCompanies(h.ctx);
});
beforeEach(() => store.saveConfig({ auto_login: true, auto_login_sites: 'all' }));
after(async () => { await h.close(); local.stop(); fs.rmSync(HOME, { recursive: true, force: true }); });

test('makes an account with its own password and carries on to the form', async () => {
  const at = host(); const site = fake.site(at, { terms: true });
  const v = await open(at);
  assert.equal(v.state, 'form'); assert.equal(v.page, 'My Information');
  assert.equal(site.users[EMAIL], kept.get(at)); assert.ok(kept.get(at).length >= 20);
  assert.equal(store.loadAccounts()[at].status, 'active');
});
test('signs back in with the saved password', async () => {
  const at = host(); const site = fake.site(at);
  await open(at); site.signedIn = false;
  assert.equal((await open(at)).state, 'form');
  assert.deepEqual(site.tries, { up: 1, in: 1 });
});
test('signs in when the site asks for that right after making the account', async () => {
  const at = host(); const site = fake.site(at, { after: 'signin' });
  assert.equal((await open(at)).state, 'form'); assert.deepEqual(site.tries, { up: 1, in: 1 });
});
test('goes back to the job when the site drops it on the account page', async () => {
  const at = host(); fake.site(at, { home: true });
  assert.equal((await open(at)).state, 'form');
});
test('every company gets a different password', async () => {
  const [a, b] = [host(), host()]; fake.site(a); fake.site(b);
  await open(a); await open(b); assert.notEqual(kept.get(a), kept.get(b));
});
test('a refused password is tried once, then left for the person', async () => {
  const at = host(); const site = fake.site(at, {}, { [EMAIL]: 'Something-Else-1' });
  await new (await import('../src/accounts.js')).Accounts(vault).save(at, EMAIL, 'Wrong-Password-1', 'active');
  const v = await open(at);
  assert.equal(v.state, 'login'); assert.match(v.message, /did not accept/); assert.doesNotMatch(v.message, /Wrong-Password/);
  assert.match((await open(at)).message, /not tried again/); assert.equal(site.tries.in, 1);
});
test('an account the person made before is theirs to sign in to', async () => {
  const at = host(); const site = fake.site(at, {}, { [EMAIL]: 'Something-Else-1' });
  assert.match((await open(at)).message, /already an account/); assert.equal(site.tries.up, 1);
});
test('an account that was only half made is finished with the same password', async () => {
  const at = host(); const site = fake.site(at);
  await new (await import('../src/accounts.js')).Accounts(vault).save(at, EMAIL, 'Half-Made-Pass-1', 'pending');
  assert.equal((await open(at)).state, 'form'); assert.equal(site.users[EMAIL], 'Half-Made-Pass-1');
});
for (const [name, mode, re] of [
  ['a one-time code', { after: 'code' }, /one-time code/], ['an emailed link', { after: 'verify' }, /emailed a link/], ['a CAPTCHA', { captcha: true }, /only has to do the CAPTCHA/],
  ['a checkbox nobody agreed to', { extra: true }, /checkbox/], ['a form that sends the password elsewhere', { steal: true }, /different site/]]) {
  test(`stops for ${name}`, async () => { const at = host(); fake.site(at, mode); const v = await open(at); assert.equal(v.state, 'login'); assert.match(v.message, re); assert.deepEqual(v.questions, []); });
}
test('does nothing by itself when switched off, or without a keychain', async () => {
  store.saveConfig({ auto_login: false });
  let at = host(); let site = fake.site(at);
  assert.match((await open(at)).message, /automatic sign-in is off/); assert.equal(site.tries.up, 0);
  store.saveConfig({ auto_login: true });
  at = host(); site = fake.site(at); const { set } = vault; vault.set = async () => { throw new Error('no keychain'); };
  try { assert.match((await open(at)).message, /no keychain/); assert.equal(site.tries.up, 0); } finally { vault.set = set; }
});
test('notices when the person has signed in, and carries on', async () => {
  store.saveConfig({ auto_login: false });
  const at = host(); const site = fake.site(at, { home: true }); await open(at);
  h.personWait = 15000;
  setTimeout(() => { site.signedIn = true; h.page.evaluate(() => home()); }, 1500);
  try { assert.equal((await h.questions()).state, 'form'); } finally { h.personWait = 0; }
});
test('no password reaches the AI, the log or any file', async () => {
  assert.ok(kept.size > 8 && files(HOME).length > 3);
  const everything = heard.join('\n') + files(HOME).map((f) => fs.readFileSync(f, 'latin1')).join('\n');
  for (const p of kept.values()) assert.ok(!everything.includes(p));
});
test('a password typed by the person is never read, even with "show password" on', async () => {
  await h.open(`${local.url}/login/a`);
  await h.page.fill('#pw', 'Typed-By-A-Person-1'); await h.page.fill('#em', 'someone@example.com');
  await h.page.evaluate(() => { document.getElementById('pw').type = 'text'; });
  const v = await h.questions();
  assert.equal(v.state, 'login'); assert.doesNotMatch(JSON.stringify(v), /Typed-By|someone@/);
  assert.match((await h.fill({ Password: 'x', 'Email Address': 'y' })).problems[0].why, /needs the user \(login\)/);
  await h.shot('login.png'); assert.ok(!fs.existsSync(path.join(h.log.dir, 'login.png')));
});
test('spots two-step sign-ins, split code boxes and sign-ins in a frame', async () => {
  const at = async (html) => { await h.page.setContent(html); return (await h.scan()).signin?.step; };
  assert.equal(await at('<h1>Sign in</h1><label>Email <input type=email></label><button>Next</button>'), 'sign_in');
  assert.equal(await at(`<h1>Enter it</h1>${'<input maxlength=1>'.repeat(6)}`), 'code');
  assert.equal(await at('<h1>Careers</h1><iframe width=400 height=300 srcdoc="<input type=password>"></iframe>'), 'sign_in');
  assert.equal(await at('<h1>Apply</h1><label>Email <input type=email></label><label>Name <input></label><button>Next</button>'), undefined);
  assert.equal(await at('<h1>Apply</h1><label>Passport country <input></label><label>Name <input></label><button>Next</button>'), undefined);
});
test('links that lead somewhere unsafe are not opened', async () => {
  for (const u of ['file:///etc/passwd', 'javascript:alert(1)', 'https://myworkdayjobs.com@evil.example/job', 'https://acme.wd5.myworkdayjobs.com.evil.example/job', 'https://myworkdayjobs-login.com/job', 'https://192.168.1.1/', 'https://localhost/', 'https://printer.local/', 'https://[::1]/']) assert.equal((await h.open(u)).state, 'unsafe_link', u);
  for (const u of ['https://acme.wd5.myworkdayjobs.com/x', 'https://careers.clever.com/1', 'https://jobs.lever.co/a/b', 'https://jobs.example.co.uk/1']) assert.ok(checkLink(u).url, u);
  assert.equal(checkLink('http://jobs.example.com/1').url, 'https://jobs.example.com/1');
  assert.match(signInWarning('https://sign-in.example.net/', 'https://jobs.example.com/1'), /example\.net/);
  assert.equal(cleanUrl('https://jobs.example.com/1?gh_jid=5&token=abc'), 'https://jobs.example.com/1?gh_jid=5');
  // Here they are the job's own number, so two jobs must not look like one.
  assert.match(cleanUrl('https://boards.greenhouse.io/embed/job_app?for=x&token=123'), /token=123/); assert.match(cleanUrl('https://careers.foo.com/job?code=REQ1'), /code=REQ1/);
  const key = (n) => store.jobKey(cleanUrl(`https://boards.greenhouse.io/embed/job_app?for=x&token=${n}`)); assert.notEqual(key(1), key(2));
  assert.doesNotMatch(cleanUrl('https://careers.foo.com/login/callback?code=123456'), /123456/); assert.doesNotMatch(cleanUrl('https://boards.greenhouse.io/embed/job_app?token=ab12cd'), /ab12cd/);
});
test('passwords are only ever typed on the Workday site they belong to', () => {
  assert.equal(accountSite('https://acme.wd5.myworkdayjobs.com/a'), 'acme.wd5.myworkdayjobs.com');
  assert.equal(accountSite('https://wd5.myworkdaysite.com/en-US/recruiting/acme/careers'), 'wd5.myworkdaysite.com/acme');
  assert.notEqual(accountSite('https://wd5.myworkdaysite.com/recruiting/acme/x'), accountSite('https://wd5.myworkdaysite.com/recruiting/other/x'));
  for (const u of ['http://acme.wd5.myworkdayjobs.com/', 'https://acme.wd5.myworkdayjobs.com.evil.example/', 'https://acme.wd5.myworkdayjobs.com:8443/', 'https://accounts.google.com/']) assert.equal(accountSite(u), null, u);
  for (let i = 0; i < 200; i++) assert.match(makePassword(), /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^\w]|.*_).{24}$/);
});
test('the browser folder is private and Chrome never saves passwords in it', { skip: process.platform === 'win32' }, () => {
  assert.equal(fs.statSync(HOME).mode & 0o777, 0o700); assert.equal(fs.statSync(path.join(HOME, 'browser')).mode & 0o777, 0o700);
  assert.equal(JSON.parse(fs.readFileSync(path.join(HOME, 'browser/Default/Preferences'))).credentials_enable_service, false);
});
