import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'opensubmit-resumes-'));
process.env.OPENSUBMIT_HOME = path.join(dir, 'home'); process.env.OPENSUBMIT_HEADLESS = '1';
const { Harness } = await import('../src/harness.js');
const store = await import('../src/store.js');
const { addResume, choiceOf, library, rank, resumesFolder, setAlways } = await import('../src/tailor/library.js');
const { outline } = await import('../src/tailor/resume.js');
const { tailorResume } = await import('../src/tailor/documents.js');
const { startTracker } = await import('../src/tracker/server.js');

// A made-up person with two resumes for the same two jobs.
const make = (a, b, skills) => `Asha Rao
asha@example.com
Experience
Shift Lead, Acme Cafe, Tulsa, OK May 2024 – Aug 2026
${a.map((l) => `- ${l}`).join('\n')}
Office Assistant, Globex, Tulsa, OK Jan 2023 – Apr 2024
${b.map((l) => `- ${l}`).join('\n')}
Skills
${skills}`;
const CAFE = make(['Ran the espresso bar for 200 guests a day', 'Trained four baristas on food safety'], ['Greeted visitors at the front desk'], 'Espresso, Cash handling, Food safety');
const OFFICE = make(['Kept the weekly schedule and payroll sheet for 12 staff'], ['Entered 300 invoices a month in QuickBooks', 'Answered phones and booked travel'], 'QuickBooks, Excel, Invoices, Payroll');
const main = path.join(dir, 'resume.txt');
const profile = { first_name: 'Asha', last_name: 'Rao', email: 'asha@example.com', resume: main, country: 'United States of America', education: [],
  work: [{ title: 'Shift Lead', company: 'Acme Cafe', location: 'Tulsa, OK', from: '05/2024', to: '08/2026', description: 'Ran the espresso bar for 200 guests a day\nTrained four baristas on food safety' }, { title: 'Office Assistant', company: 'Globex', location: 'Tulsa, OK', from: '01/2023', to: '04/2024', description: 'Greeted visitors at the front desk' }] };
const JOBS = { office: ['Bookkeeping Assistant', 'Enter invoices in QuickBooks, help with payroll and keep Excel sheets tidy. '], cafe: ['Barista', 'Make espresso drinks, follow food safety rules and greet guests. '] };
let site; let h; const url = (kind, n) => `http://127.0.0.1:${site.address().port}/${kind}/${n}`;
before(async () => {
  fs.writeFileSync(main, CAFE); store.saveProfile(profile); fs.writeFileSync(path.join(resumesFolder(), 'office.txt'), OFFICE);
  site = http.createServer((q, res) => { const [title, text] = JOBS[q.url.split('/')[1]] || JOBS.cafe; res.setHeader('content-type', 'text/html; charset=utf-8').end(`<title>${title}</title><h1>${title}</h1><p>${text.repeat(4)}</p><button type=button id=go>Apply</button><form></form><script>go.onclick=()=>{go.remove();document.querySelector('form').innerHTML='<div><label for=r>Resume/CV*</label><input id=r type=file required></div><button type=submit>Submit application</button>'}</script>`); });
  await new Promise((r) => site.listen(0, '127.0.0.1', r)); h = new Harness();
});
after(async () => { await h.close(); site.close(); fs.rmSync(dir, { recursive: true, force: true }); });

test('finds resumes in the folder, and says which files it will not use', async () => {
  const at = (n, t) => fs.writeFileSync(path.join(resumesFolder(), n), t);
  at('friend.txt', OFFICE.replace('Asha Rao', 'Ben Ode').replace('asha@', 'ben@')); at('photo.png', 'x'); at('same-as-main.txt', CAFE); at('.DS_Store', 'x');
  const r = await library();
  assert.deepEqual(r.resumes.map((x) => x.name), ['resume.txt', 'office.txt']);
  assert.deepEqual(r.left_out.map((x) => x.name).sort(), ['friend.txt', 'photo.png']);
  await assert.rejects(addResume(path.join(resumesFolder(), 'friend.txt')), /someone else/);
  const mine = path.join(dir, 'night.txt'); fs.writeFileSync(mine, OFFICE.replace('Excel', 'Word')); assert.equal(await addResume(mine), 'night.txt');
  for (const n of ['friend.txt', 'photo.png', 'same-as-main.txt', 'night.txt']) fs.rmSync(path.join(resumesFolder(), n));
});

test('picks by what the job asks for, and the file name counts', async () => {
  const { resumes } = await library(); const best = (job, posting) => rank(resumes, { job, posting }, profile)[0].name;
  assert.equal(best(...JOBS.office), 'office.txt'); assert.equal(best(...JOBS.cafe), 'resume.txt');
  assert.equal(best('Office Manager', ''), 'office.txt');
  assert.equal(best('Zookeeper', 'Feed the lions'), 'resume.txt', 'nothing to go on, so the one in the profile');
});

test('a line never moves to another employer, whatever the resume looks like', () => {
  const o = outline(profile, OFFICE, { other: true });
  assert.deepEqual(o.jobs.map((j) => [j.company, j.lines.map((l) => l.text)]), [['Acme Cafe', ['Kept the weekly schedule and payroll sheet for 12 staff']], ['Globex', ['Entered 300 invoices a month in QuickBooks', 'Answered phones and booked travel']]]);
  assert.deepEqual(outline(profile, OFFICE.replace(/^- /gm, ''), { other: true }).jobs[1].lines.length, 2);
  const stop = (t, re) => assert.throws(() => outline(profile, t, { other: true }), re);
  stop(OFFICE.replace('Skills', 'Clerk, Initech 2021 – 2022\n- Filed papers\nSkills'), /not in the profile/);
  stop(OFFICE.replace('Skills', 'Initech\nClerk 2021 – 2022\n- Filed papers\nSkills'), /not in the profile/);
  stop(OFFICE.replace('Experience\n', 'Experience\nClerk, Initech 2021 – 2022\n- Filed papers\n'), /not in the profile/);
  stop(OFFICE.replace('Office Assistant, Globex', 'Office Manager, Globex'), /describes Globex differently/);
  stop(OFFICE.replace('Experience', 'Things I did'), /no Experience heading/);
  const one = outline(profile, OFFICE.replace(/Office Assistant[\s\S]*?(?=Skills)/, ''), { other: true });
  assert.deepEqual(one.jobs.map((j) => j.company), ['Acme Cafe'], 'a job left out of this resume stays out');
});

test('with no AI, the best fit goes in under the person\'s name', async () => {
  await h.open(url('office', 1)); assert.equal(choiceOf(h.log.dir).name, 'office.txt');
  const r = await h.autofill(); assert.deepEqual(r.problems, []);
  assert.equal(h.log.rec.documents.resume.from, 'office.txt'); assert.equal(path.basename(h.log.rec.documents.resume.file), 'Asha_Rao_Resume.txt');
  assert.match(fs.readFileSync(h.log.rec.documents.resume.file, 'utf8'), /QuickBooks/);
});

test('an AI tailors the picked resume, can switch, and never against the person\'s choice', async () => {
  h.tailors = true; await h.open(url('office', 2));
  const m = await tailorResume(h); assert.equal(m.using_resume, 'office.txt'); assert.deepEqual(m.other_resumes.map((r) => r.name), ['resume.txt']);
  assert.match(JSON.stringify(m.resume), /300 invoices/); assert.doesNotMatch(JSON.stringify(m.resume), /espresso/i);
  const shown = await tailorResume(h, { first: ['w2.2'] }); assert.equal(shown.show_user.resume, 'office.txt');
  assert.equal((await tailorResume(h, { user_checked: true })).ready, true);
  const again = await tailorResume(h, { resume: 'resume', user_said: true }); assert.equal(again.using_resume, 'resume.txt');
  assert.match((await h.autofill()).problems[0].why, /tailor_resume/, 'the one made from the old choice is not used');
  assert.equal((await tailorResume(h, { user_checked: true })).ready, false);
  assert.match((await tailorResume(h, { resume: 'office.txt' })).message, /user chose resume\.txt/);
  assert.equal((await tailorResume(h, { resume: 'nope', user_said: true })).ready, false);
});

test('one resume for every job, when the person says so', async () => {
  await setAlways('resume.txt'); await h.open(url('office', 3)); assert.equal(choiceOf(h.log.dir).name, 'resume.txt');
  await setAlways('best'); await assert.rejects(setAlways('nope'), /no resume called/);
});

test('the tracker page can change it until the application is sent', async () => {
  await h.open(url('office', 4)); const t = await startTracker();
  try {
    const ask = async (p, body, key) => { const r = await fetch(`http://${t.host}${p}`, { method: body ? 'POST' : 'GET', headers: { ...(key ? { 'x-opensubmit-key': key } : {}), ...(body ? { 'content-type': 'application/json' } : {}) }, body: body && JSON.stringify(body) }); return { code: r.status, v: await r.json() }; };
    const { key } = (await ask('/api/start', { link: t.link().split('#')[1] })).v;
    const id = (await ask('/api/list', null, key)).v.applications.find((a) => a.url === url('office', 4)).id; const at = `/api/application?id=${encodeURIComponent(id)}`;
    assert.deepEqual((await ask(at, null, key)).v.resume.names, ['resume.txt', 'office.txt']);
    assert.equal((await ask('/api/resume', { id, name: 'resume.txt' }, key)).code, 200); assert.equal(choiceOf(h.log.dir).by, 'you');
    assert.equal((await ask('/api/resume', { id, name: '../../etc/passwd' }, key)).code, 400);
    h.log.status('submitted'); assert.equal((await ask('/api/resume', { id, name: 'office.txt' }, key)).code, 400);
  } finally { t.stop(); }
});

test('with only the profile\'s resume, nothing changes', async () => {
  fs.rmSync(path.join(resumesFolder(), 'office.txt')); h.tailors = false;
  await h.open(url('cafe', 5)); assert.equal(choiceOf(h.log.dir), null);
  assert.ok((await h.autofill()).filled.some((i) => /resume/i.test(i))); assert.equal(h.log.rec.documents, undefined);
});

test('an AI cannot add a file or change the choice for every job without the person asking', async () => {
  const { addTailorTools } = await import('../src/tailor/tools.js'); const tools = {}; addTailorTools((name, _, __, run) => { tools[name] = run; }, { log: h.log });
  const f = path.join(dir, 'tax.txt'); fs.writeFileSync(f, CAFE.replace('Shift Lead', 'Wages'));
  try {
    assert.match((await tools.resumes({ add: f })).message, /Ask the user/); assert.match((await tools.resumes({ always: 'resume' })).message, /Ask the user/);
    assert.equal(fs.existsSync(path.join(resumesFolder(), path.basename(f))), false);
    assert.match((await tools.resumes({ add: f, user_said: true })).done, /Added/);
  } finally { fs.rmSync(f, { force: true }); }
});
