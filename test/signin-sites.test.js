// Automatic sign-in on sites other than Workday: it gets through ordinary pages, and stops for the things only a person can do.
import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fakeSites } from './fake-sites.js';

const HOME = process.env.OPENSUBMIT_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'opensubmit-sites-'));
process.env.OPENSUBMIT_HEADLESS = '1';
const { Harness } = await import('../src/harness.js');
const { accountSite, tickBox } = await import('../src/accounts.js');
const { mayHaveAccount, lockBrowserFolder } = await import('../src/safety.js');
const { confirmCode } = await import('../src/mail.js');
const store = await import('../src/store.js');
const kept = new Map();
const vault = { get: async (s) => kept.get(s) ?? null, set: async (s, p) => { kept.set(s, p); }, remove: async (s) => { kept.delete(s); } };
const EMAIL = 'asha@example.com';
let h; let fake; const heard = [];
const open = async (host) => { const v = await h.open(`https://${host}/job`); heard.push(JSON.stringify(v)); return v; };
const files = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((f) => (f.name === 'browser' ? [] : f.isDirectory() ? files(path.join(dir, f.name)) : [path.join(dir, f.name)]));

before(async () => {
  store.saveProfile({ first_name: 'Asha', last_name: 'Rao', email: EMAIL });
  h = new Harness({ vault }); h.personWait = 0; await h.browser(); fake = await fakeSites(h.ctx);
});
beforeEach(() => store.saveConfig({ auto_login: true, auto_login_sites: 'all' }));
after(async () => { await h.close(); fs.rmSync(HOME, { recursive: true, force: true }); });

test('makes an account through a separate sign-up page, agrees to plain terms and leaves news alone', async () => {
  const s = fake.site('acme.taleo.net', 'link');
  const v = await open('acme.taleo.net');
  assert.equal(v.state, 'form', v.message); assert.deepEqual(s.tries, { up: 1, in: 0 });
  const sent = fake.seen.at(-1);
  assert.deepEqual([sent.first, sent.last, sent.email, sent.email2, sent.terms, sent.news], ['Asha', 'Rao', EMAIL, EMAIL, 'on', false]);
  assert.equal(sent.password, sent.again); assert.equal(kept.get('acme.taleo.net'), sent.password);
  assert.match(store.loadAccounts()['acme.taleo.net'].agreed[0], /Terms of Use/);
  s.in = false;
  assert.equal((await open('acme.taleo.net')).state, 'form'); assert.deepEqual(s.tries, { up: 1, in: 1 }); // and signs in the next time
});
test('handles both forms on one page', async () => {
  const s = fake.site('jobs.both.example', 'both');
  const v = await open('jobs.both.example');
  assert.equal(v.state, 'form', v.message); assert.deepEqual(s.tries, { up: 1, in: 1 });
});
test('handles the email first and the password on the next page', async () => {
  const s = fake.site('jobs.steps.example', 'steps');
  assert.equal((await open('jobs.steps.example')).state, 'form');
  s.in = false; const v = await open('jobs.steps.example');
  assert.equal(v.state, 'form', v.message); assert.deepEqual(s.tries, { up: 1, in: 1 });
});
test('works inside a frame', async () => {
  const s = fake.site('jobs.frame.example', 'frame');
  await open('jobs.frame.example'); assert.equal(s.tries.up, 1);
});
test('keeps to the longest password a site takes, and asks when that is too short', async () => {
  fake.site('jobs.short.example', 'short'); assert.equal((await open('jobs.short.example')).state, 'form');
  assert.equal(kept.get('jobs.short.example').length, 16);
  const s = fake.site('jobs.tiny.example', 'tiny'); const v = await open('jobs.tiny.example');
  assert.match(v.message, /8 characters or fewer/); assert.equal(s.tries.up, 0); assert.equal(kept.has('jobs.tiny.example'), false);
});
test('fills everything in and leaves only the CAPTCHA to the person', async () => {
  const s = fake.site('jobs.captcha.example', 'captcha'); const v = await open('jobs.captcha.example');
  assert.match(v.message, /only has to do the CAPTCHA/); assert.equal(s.tries.up, 0);
  assert.equal(await h.page.inputValue('#p'), kept.get('jobs.captcha.example')); assert.equal(await h.page.inputValue('#e'), EMAIL);
});
for (const [kind, why] of [['asks', /Clearance number/], ['odd', /checkbox the user should read/], ['apply', /not sure|no button/], ['google', /no email option/], ['sealed', /can't fill/], ['switch', /different site/]]) {
  test(`stops and says why: ${kind}`, async () => {
    const s = fake.site(`jobs.${kind}.example`, kind); const v = await open(`jobs.${kind}.example`);
    assert.match(v.message, why); assert.deepEqual(s.tries, { up: 0, in: 0 });
  });
}
test('a code sent to a phone is for the person', async () => {
  fake.site('jobs.phone.example', 'phone'); assert.match((await open('jobs.phone.example')).message, /from a phone or an app/);
});
test('an account the person made earlier is tried no more than once', async () => {
  const s = fake.site('jobs.mine.example', 'link', { [EMAIL]: 'their own' });
  assert.match((await open('jobs.mine.example')).message, /already an account/);
  await open('jobs.mine.example'); assert.deepEqual(s.tries, { up: 1, in: 0 });
});
test('never makes an account on a site that has nothing to do with the job', async () => {
  const other = fake.site('login.stranger.example', 'link'); fake.site('jobs.lure.com', 'link', {}, 'https://login.stranger.example/login');
  const v = await open('jobs.lure.com');
  assert.match(v.message, /not the job's own site/); assert.deepEqual(other.tries, { up: 0, in: 0 });
});
test('a shared address that does not name the company is for the person', async () => {
  const s = fake.site('career4.successfactors.com', 'link');
  assert.match((await open('career4.successfactors.com')).message, /many companies share/); assert.equal(s.tries.up, 0);
});
test('a yes given for Workday does not count for other sites', async () => {
  store.saveConfig({ auto_login: true, auto_login_sites: null });
  const s = fake.site('jobs.old.example', 'link');
  assert.match((await open('jobs.old.example')).message, /only agreed to for Workday/); assert.equal(s.tries.up, 0);
});
test('which sites, boxes and codes count', () => {
  assert.equal(accountSite('https://career5.successfactors.eu/career?company=AcmeP'), 'career5.successfactors.eu/acmep');
  assert.notEqual(accountSite('https://recruiting.ultipro.com/ACM1/JobBoard/x'), accountSite('https://recruiting.ultipro.com/OTH2/JobBoard/x'));
  for (const [a, b] of [['https://jobs.jobvite.com/acme/job/o1', 'https://jobs.jobvite.com/careers/other/job/o2'], ['https://www.paycomonline.net/v4/ats/web.php/jobs?clientkey=AA', 'https://www.paycomonline.net/v4/ats/web.php/jobs?clientkey=BB']]) assert.notEqual(accountSite(a), accountSite(b));
  assert.equal(accountSite('https://jobs.jobvite.com/careers/acme/job/o1'), accountSite('https://jobs.jobvite.com/acme/login'));
  for (const u of ['https://accounts.google.com/', 'https://www.linkedin.com/login', 'http://jobs.acme.com/', 'https://jobs.acme.com:8443/']) assert.equal(accountSite(u), null, u);
  assert.equal(mayHaveAccount('https://login.acme.com/', ['https://jobs.acme.com/1']), true);
  assert.equal(mayHaveAccount('https://acme.taleo.net/', ['https://jobs.acme.com/1']), true);
  assert.equal(mayHaveAccount('https://other.com/', ['https://jobs.acme.com/1']), false);
  assert.equal(tickBox({ text: 'By creating an account, I agree to the Terms of Use', needed: true }), 'tick');
  assert.equal(tickBox({ text: 'I agree to the terms and to receive marketing', needed: true }), 'ask');
  assert.equal(tickBox({ text: 'Remember me', needed: false }), 'leave');
  const mail = (from) => ({ headers: [{ key: 'authentication-results', value: `mx.google.com; dmarc=pass header.from=${from}` }], text: 'Your code is 123456' });
  assert.equal(confirmCode(mail('mail.acme.com'), 'jobs.acme.com'), '123456'); assert.equal(confirmCode(mail('evil.com'), 'jobs.acme.com'), null);
});
test('a broken Chrome settings file does not leave password saving on', () => {
  const old = process.env.OPENSUBMIT_HOME; const dir = process.env.OPENSUBMIT_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'opensubmit-prefs-'));
  try {
    const file = path.join(dir, 'browser/Default/Preferences'); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, '{oops');
    lockBrowserFolder(); assert.equal(JSON.parse(fs.readFileSync(file)).credentials_enable_service, false);
  } finally { process.env.OPENSUBMIT_HOME = old; fs.rmSync(dir, { recursive: true, force: true }); }
});
test('no password reached the AI, a file or the wrong site', () => {
  const secrets = [...kept.values()]; assert.ok(secrets.length > 6); assert.equal(new Set(secrets).size, secrets.length);
  const all = heard.join('\n') + files(HOME).map((f) => fs.readFileSync(f, 'latin1')).join('\n');
  for (const p of secrets) assert.ok(!all.includes(p));
  for (const x of fake.seen) if (x.password) assert.equal(x.password, kept.get(x.host));
});
