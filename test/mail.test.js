// Emailed codes and links: used only on the site that sent them, and no mail gets out.
import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fakeCompanies } from './fake-signin.js';

const HOME = process.env.OPENSUBMIT_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'opensubmit-mail-'));
process.env.OPENSUBMIT_HEADLESS = '1';
const { Harness } = await import('../src/harness.js');
const { accountSite } = await import('../src/accounts.js');
const { Mailbox, confirmCode, confirmLink, realSender } = await import('../src/mail.js');
const { askEmailCodes } = await import('../src/accounts-cli.js');
const store = await import('../src/store.js');

const BOX = 'asha.jobs@gmail.com'; const APP = 'abcdefghijklmnop';
const kept = new Map();
const vault = { get: async (s) => kept.get(s) ?? null, set: async (s, p) => { kept.set(s, p); }, remove: async (s) => { kept.delete(s); } };
// Stands in for Gmail, with only the calls OpenSubmit is allowed to make.
let mail = []; let logins = 0; let reads = 0; let exists = 3;
const connect = async (address, password) => {
  if (address !== BOX || password !== APP) throw new Error(`refused ${password}`);
  logins++;
  return {
    mailboxOpen: async (name, o) => { assert.equal(name, 'INBOX'); assert.equal(o.readOnly, true); return { exists }; },
    search: async () => mail.map((_, i) => i + 1), noop: async () => {}, logout: async () => {},
    fetchOne: async (uid, q) => { const m = mail[uid - 1]; if (q.source) reads++; return q.source ? { source: Buffer.from(m.raw) } : { internalDate: m.at, size: m.raw.length }; },
  };
};
const letter = ({ from = 'acme@myworkday.com', auth = 'mx.google.com; dkim=pass header.i=@myworkday.com; dmarc=pass (p=REJECT sp=REJECT dis=NONE) header.from=myworkday.com', subject = 'Verify your account', html, at = new Date() }) => ({ at, raw: `Authentication-Results: ${auth}\r\nFrom: Careers <${from}>\r\nTo: ${BOX}\r\nSubject: ${subject}\r\nMIME-Version: 1.0\r\nContent-Type: text/html; charset=utf-8\r\n\r\n${html}\r\n` });

let h; let fake; let n = 0; const heard = [];
const host = () => `acme${++n}.wd5.myworkdayjobs.com`;
const open = async (at) => { const v = await h.open(`https://${at}/en-US/careers/job/Pittsburgh/Test-Engineer_R${n}`); heard.push(JSON.stringify(v)); return v; };
const files = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((f) => (f.name === 'browser' ? [] : f.isDirectory() ? files(path.join(dir, f.name)) : [path.join(dir, f.name)]));

before(async () => {
  store.saveProfile({ first_name: 'Asha', last_name: 'Rao', email: 'asha@example.com' });
  const box = new Mailbox(vault, connect); box.every = 50;
  const wait = box.wait.bind(box); box.wait = (o) => wait({ ...o, ms: 1500 });
  h = new Harness({ vault, mail: box }); await h.browser(); fake = await fakeCompanies(h.ctx);
});
beforeEach(() => { mail = []; kept.set(`mailbox:${BOX}`, APP); store.saveConfig({ auto_login: true, mail: { address: BOX } }); });
after(async () => { await h.close(); fs.rmSync(HOME, { recursive: true, force: true }); });

test('opens the emailed link, signs in and carries on to the form', async () => {
  const at = host(); const site = fake.site(at, { after: 'verify' }); site.token = 'secret-token-1';
  site.onSent = () => mail.push(letter({ html: `<p>Welcome</p><a href="https://${at}/en-US/careers/activate/secret-token-1">Verify your email</a> <a href="https://${at}/en-US/careers/passwordreset/x">Reset password</a>` }));
  assert.equal((await open(at)).state, 'form'); assert.ok(site.users[BOX]); assert.equal(store.loadAccounts()[at].status, 'active');
});
test('types the emailed code and carries on', async () => {
  const at = host(); const site = fake.site(at, { after: 'code' }); site.code = '482913';
  site.onSent = () => mail.push(letter({ subject: `Acme${n} sign-in`, html: 'Your verification code is <b>482913</b>. It lasts 10 minutes.' }));
  assert.equal((await open(at)).state, 'form');
});
test('a code from another company, a fake sender or an old email is not used', async () => {
  const at = host(); const site = fake.site(at, { after: 'code' }); site.code = '482913';
  site.onSent = () => mail.push(
    letter({ from: 'globex@myworkday.com', html: 'Globex code: 111111' }),
    letter({ from: `acme${n}@myworkday.com`, auth: `mx.google.com; dmarc=fail header.from=myworkday.com\r\nAuthentication-Results: mx.google.com; dmarc=pass header.from=myworkday.com`, html: `Acme${n} code: 222222` }),
    letter({ html: `Acme${n} code: 333333`, at: new Date(Date.now() - 3600e3) }));
  const v = await open(at);
  assert.equal(v.state, 'login'); assert.match(v.message, /one-time code, and no matching email/); assert.match(v.message, /needs_user/); assert.doesNotMatch(v.message, /111111|222222|333333/);
});
test('a link to any other site is not opened', async () => {
  const at = host(); const site = fake.site(at, { after: 'verify' });
  site.onSent = () => mail.push(letter({ html: `<a href="https://${at}.evil.example/activate/1">Verify your email</a><a href="https://other.wd5.myworkdayjobs.com/x/activate/1">Verify</a><a href="http://${at}/x/activate/1">Verify</a>` }));
  const v = await open(at); assert.equal(v.state, 'login'); assert.match(v.message, /no matching email/); assert.equal(new URL(h.page.url()).hostname, at);
});
test('no inbox connected: it is never opened, and the person is asked', async () => {
  store.saveConfig({ mail: null }); const was = logins;
  const at = host(); fake.site(at, { after: 'code' });
  assert.match((await open(at)).message, /one-time code/); assert.equal(logins, was);
});
test('signing in without an emailed check never opens the inbox', async () => { const was = logins; const at = host(); fake.site(at); assert.equal((await open(at)).state, 'form'); assert.equal(logins, was); });
test('picking the link and the code', () => {
  const site = 'acme.wd5.myworkdayjobs.com'; const link = (html) => confirmLink({ html }, site, accountSite);
  assert.equal(link(`<a href="https://${site}/x/activate/a?x=1&amp;y=2">Go</a>`), `https://${site}/x/activate/a?x=1&y=2`);
  assert.equal(link(`<a href="https://${site}/x/activate/a">Go</a><a href="https://${site}/x/activate/b">Go</a>`), null);
  assert.equal(link(`<a href="https://${site}/x/job/1">See this job</a>`), null);
  const headers = [{ key: 'authentication-results', value: 'mx.google.com; dmarc=pass (p=REJECT) header.from=myworkday.com' }];
  const code = (text) => confirmCode({ headers, from: { address: 'acme@myworkday.com' }, text }, site);
  assert.equal(code('Use 4821 as your code. Call 412-555-0100.'), '4821'); assert.equal(code('code 1234 or code 5678'), null); assert.equal(code('Requisition 55512 is open'), null);
  assert.equal(realSender([{ key: 'authentication-results', value: 'evil.example; dmarc=pass header.from=myworkday.com' }, ...headers]), null);
});
test('setup: Enter means the person does it, and passwords that are not app passwords are turned away', async () => {
  store.saveConfig({ mail: null, asked_email_codes: false }); const said = [];
  assert.equal(await askEmailCodes((x) => said.push(x), async () => ''), false);
  assert.equal(store.loadConfig().asked_email_codes, true); assert.equal(store.loadConfig().mail, null);
  assert.match(said.join('\n'), /whole mailbox/);
  const ask = async (q) => (/1, 2 or 3/.test(q) ? '2' : BOX); ask.hidden = async () => 'My-Real-Password1';
  assert.equal(await askEmailCodes((x) => said.push(x), ask), false); assert.equal(store.loadConfig().mail, null); assert.doesNotMatch(said.join('\n'), /My-Real/);
});
test('connecting tests the login first, and turning it off removes the password', async () => {
  const { connectMail } = await import('../src/accounts-cli.js'); kept.clear(); store.saveConfig({ mail: null }); const said = [];
  const ask = async (q) => (/Connect it\?/.test(q) ? 'no' : BOX); ask.hidden = async () => 'abcd efgh ijkl mnop'; const box = new Mailbox(vault, connect);
  exists = 9000; assert.equal(await connectMail((x) => said.push(x), ask, { box }), false);
  exists = 3; assert.equal(await connectMail((x) => said.push(x), ask, { box }), true); assert.equal(kept.get(`mailbox:${BOX}`), APP); assert.equal(box.address(), BOX);
  await box.off(); assert.equal(kept.size, 0); assert.equal(box.address(), null);
});
test('no mail, code, link or password reaches the AI, the log or any file', () => {
  assert.ok(reads >= 4);
  const all = heard.join('\n') + files(HOME).map((f) => fs.readFileSync(f, 'latin1')).join('\n');
  assert.doesNotMatch(all, /482913|secret-token|111111|222222|Verify your email|abcdefghijklmnop/);
});
