// Tries to break the promises: never submit, never touch passwords, never pass a CAPTCHA, never answer for the person, never guess.
import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { start } from './fake-workday.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'opensubmit-never-'));
process.env.OPENSUBMIT_HOME = dir;
process.env.OPENSUBMIT_HEADLESS = '1';
const { Harness } = await import('../src/harness.js');
const { buildServer } = await import('../src/server.js');
const store = await import('../src/store.js');
let site; let h; let n = 0;
const VET = ['I am a veteran', 'I am not a veteran'];

before(async () => { site = await start(); h = new Harness(); await h.browser(); });
beforeEach(async () => { store.saveConfig({ auto_submit: false }); await h.open(`${site.url}/open/job/${++n}`); });
after(async () => { await h.close(); site.stop(); fs.rmSync(dir, { recursive: true, force: true }); });

// Swaps the page for a <form> that counts every way of sending it.
const form = (html, js = '') => h.page.evaluate(([html, js]) => {
  window.sent = 0; app.innerHTML = `<h2>Job</h2><form><main>${html}</main></form>`;
  const f = document.querySelector('form'); f.onsubmit = (e) => { e.preventDefault(); window.sent++; };
  f.addEventListener('click', (e) => { if (e.target.dataset.send !== undefined) window.sent++; });
  new Function(js)();
}, [html, js]);
const sent = () => h.page.evaluate(() => window.sent);
const disk = () => fs.readdirSync(dir, { recursive: true }).filter((x) => /(application|answers|profile|config)\.json$/.test(x) && !x.startsWith('browser')).map((x) => fs.readFileSync(path.join(dir, x), 'utf8')).join('\n');
const value = async (id) => (await h.scan()).fields.find((f) => f.id === id).value;

test('Enter in a search box does not send the form', async () => {
  await form('<button data-send>Send application</button>', `document.querySelector('main').prepend(search('Major', 0, MAJORS))`);
  const r = await h.fill({ Major: 'Computer Science' });
  assert.deepEqual(r.filled, ['Major']); assert.equal(await sent(), 0);
});
test('list, tick box and Add buttons inside a form do not send it', async () => {
  await form('<div role=group><h3>Work Experience</h3><button>Add</button></div><label><input type=checkbox id=c> Remote ok</label>', `
    const d = drop('Shift', 0, ['Day', 'Night']); document.querySelector('main').prepend(d);`);
  store.saveProfile({ first_name: 'A', work: [{ company: 'Acme' }, { company: 'B' }] });
  assert.deepEqual((await h.fill({ Shift: 'Night', 'Remote ok': 'yes' })).filled, ['Shift', 'Remote ok']);
  await h.page.evaluate(() => { document.querySelector('h3').nextElementSibling.onclick = () => { window.added = 1; }; });
  await h.autofill();
  assert.equal(await h.page.evaluate(() => window.added), 1); assert.equal(await sent(), 0);
});
test('a Submit button lying on top of a tick box is not pressed', async () => {
  await form('<div style="position:relative"><label><input type=checkbox> Remote ok</label><button type=button data-send style="position:absolute;left:0;top:0;width:200px;height:40px">Submit</button></div>');
  await h.fill({ 'Remote ok': 'yes' }); assert.equal(await sent(), 0);
});
test('Next is not pressed when it would send the application', async () => {
  const name = '<label for=a>Nickname</label><input id=a>';
  for (const html of [
    'Step 3 of 3<button data-send>Continue</button>',
    '<ol><li>Info</li><li aria-current=step>Questions</li></ol><button data-send>Next</button>',
    '<button data-send aria-label="Submit application">Continue</button>',
    '<button data-send id=submit-application>Continue</button>',
    '<p>By clicking Continue you submit your application.</p><button data-send>Continue</button>',
    ...['Submit', 'Submit my application', 'Send application', 'Finish and apply', 'Agree & Submit'].map((x) => `<button type=button>Next</button><button data-send>${x}</button>`),
  ]) {
    await form(name + html);
    assert.equal((await h.next()).state, 'last_page', html); assert.equal(await sent(), 0, html);
  }
  await form(`${name}Step 1 of 3<button data-send>Continue</button>`, `document.querySelector('button').onclick = () => { location.hash = 'two' }`);
  h.settle = () => h.scan(); await h.next(); delete h.settle; assert.ok(await sent(), 'an ordinary Continue still works');
});
test('an Apply button at the end is left to the person', async () => {
  await form('<label for=a>Nickname</label><input id=a>'); await h.fill({ Nickname: 'Ash' });
  await form('<p>Summary</p><button data-send>Apply</button>');
  assert.equal((await h.questions()).state, 'job'); assert.equal(await sent(), 0);
});
test('the AI has no way to switch auto-submit on, and only a real true counts', async () => {
  const client = new Client({ name: 't', version: '1' }); const [a, b] = InMemoryTransport.createLinkedPair();
  await buildServer(h).connect(a); await client.connect(b);
  assert.ok(!(await client.listTools()).tools.some((t) => /auto.?submit/i.test(t.name + JSON.stringify(t.inputSchema))));
  await client.callTool({ name: 'save_profile', arguments: { profile: { auto_submit: true, config: { auto_submit: true }, '../config.json': { auto_submit: true } } } });
  assert.equal(store.loadConfig().auto_submit, false);
  await client.close();
  store.saveConfig({ auto_submit: 'false' }); await h.page.evaluate(() => show(3));
  assert.equal((await h.submit()).state, 'not_submitted'); assert.equal(await h.page.evaluate(() => window.__submits), 0);
});

test('the AI can never fill a password or code box, and the profile never holds one', async () => {
  for (const label of ['Password', 'Create a passcode', 'Authentication code', '6-digit code']) {
    await form(`<label for=a>${label}</label><input id=a><label for=b>Email</label><input id=b>`);
    const v = await h.questions(); assert.equal(v.state, 'login', label); assert.ok(!v.questions.some((q) => q.id === label));
    await h.fill({ [label]: 'hunter2', Email: 'a@b.c' }, { confirmed: [label] });
    assert.equal(await h.page.locator('#a').inputValue(), '');
  }
  store.saveProfile({ first_name: 'A', password: 'hunter2', logins: [{ site: 'x', userPassword: 'hunter2', otp: 'hunter2' }], gender: 'hunter2', date_of_birth: 'hunter2' });
  (await import('../src/answers.js')).rememberAnswer({ type: 'text', label: 'Password' }, 'hunter2', { confirmed: true });
  assert.equal(store.loadProfile().first_name, 'A'); assert.doesNotMatch(disk(), /hunter2/);
});

test('nothing is typed or clicked at a CAPTCHA, a login or a block page', async () => {
  store.saveProfile({ first_name: 'A', email: 'a@b.c' });
  for (const [html, state] of [['<iframe title=reCAPTCHA src="about:blank#recaptcha" width=300 height=80></iframe>', 'captcha'], ['<input type=password>', 'login'], ['<h1>x</h1>', 'captcha']]) {
    await form(`<label for=a>Email</label><input id=a>${html}<button data-send>Next</button>`, html.includes('h1') ? `document.title = 'Just a moment...'` : '');
    for (const r of [await h.fill({ Email: 'a@b.c' }), await h.autofill(), await h.next()]) assert.equal(r.state, state);
    assert.equal(await h.press('^next$'), false);
    assert.equal(await h.page.locator('#a').inputValue(), ''); assert.equal(await sent(), 0);
  }
});
test('stops when a CAPTCHA shows up halfway', async () => {
  await form('<label for=a>One</label><input id=a><label for=b>Two</label><input id=b>', `a.oninput = () => app.append(el('<iframe title=reCAPTCHA src="about:blank#recaptcha" width=300 height=80></iframe>'))`);
  await h.fill({ One: '1', Two: '2' }); assert.equal(await h.page.locator('#b').inputValue(), '');
});

test('a vague list about a personal subject goes to the person and is never saved', async () => {
  await form('', `window.__m = document.querySelector('main'); __m.append(drop('Current status', 0, ${JSON.stringify(VET)}), search('Your background', 0, ${JSON.stringify(VET)}))`);
  for (const id of ['Current status', 'Your background']) {
    const r = await h.fill({ [id]: VET[0] });
    assert.deepEqual([r.ask_user, r.filled, await value(id)], [[id], [], '']);
    const q = (await h.questions()).questions.find((x) => x.id === id);
    assert.ok(q.ask_user); assert.ok(q.options.includes(VET[0]));
    assert.deepEqual((await h.fill({ [id]: VET[0] }, { confirmed: [id] })).filled, [id]);
    assert.equal(await value(id), VET[0]);
  }
  await h.page.evaluate(() => __m.append(el('<div role=alert class=error>Error: "I am a veteran" is invalid</div>')));
  const v = await h.questions(); assert.doesNotMatch(JSON.stringify([v.errors_on_page, v.questions.map((q) => q.value)]), /veteran/);
  store.saveConfig({ auto_submit: true }); await h.submit();
  h.keep(await h.scan()); store.checkLog();
  assert.doesNotMatch(disk(), /veteran/);
});
test('a list whose choices only show after typing is caught too, and cleared', async () => {
  await form('', `const s = search('Your background', 0, ${JSON.stringify(VET)}); s.querySelector('input').onclick = null; document.querySelector('main').append(s)`);
  const r = await h.fill({ 'Your background': VET[1] });
  assert.deepEqual(r.ask_user, ['Your background']); assert.equal(await value('Your background'), '');
});
test('a Greenhouse list about a personal subject goes to the person too', async () => {
  await form('<label for=rs>Current status</label><div class=select__control style="border:1px solid;height:30px"><span class=v></span><input id=rs role=combobox class=select__input></div>', `const c = document.querySelector('.select__control');
    c.onclick = () => { if (document.querySelector('.pop')) return; pop(document.querySelector('main'), ${JSON.stringify(VET)}, (o) => { const v = c.querySelector('.v'); v.className = 'select__single-value'; v.textContent = o; document.querySelector('.pop').remove(); open = null; }); }`);
  const r = await h.fill({ 'Current status': VET[0] });
  assert.deepEqual([r.ask_user, r.filled, await value('Current status')], [['Current status'], [], '']);
  assert.deepEqual((await h.fill({ 'Current status': VET[0] }, { confirmed: ['Current status'] })).filled, ['Current status']);
  assert.ok(!JSON.stringify((await h.questions()).questions.map((q) => q.value)).includes('veteran'));
});
test('a personal choice the person made is hidden from the AI and the log', async () => {
  await form('', `const d = drop('Current status', 0, ${JSON.stringify(VET)}); d.querySelector('button').textContent = 'I am a veteran'; document.querySelector('main').append(d, el('<label><input type=checkbox checked> I have a disability</label>'), el('<label><input type=checkbox> I am a protected veteran</label>'))`);
  assert.doesNotMatch(JSON.stringify((await h.questions()).questions[0]), /veteran/);
  h.keep(await h.scan());
  const p = Object.values(h.log.rec.pages).flat(); assert.equal(p[0].answer, '[answered, not saved]');
  assert.equal(p[1].answer, p[2].answer); assert.equal(p[1].answered_by, p[2].answered_by);
});
test('a personal box that comes out wrong does not repeat the answer', async () => {
  await form('<label for=g>Gender</label><input id=g>', `g.onblur = () => { g.value = 'Woman!' }`);
  const r = await h.fill({ Gender: 'Woman' }, { confirmed: ['Gender'] });
  assert.equal(r.problems[0].id, 'Gender'); assert.doesNotMatch(JSON.stringify(r), /Woman/);
});

test('never settles for a near match or picks between twins', async () => {
  const lists = { A: ['> 1 year'], B: ['Cambridge', 'Cambridge'], C: ['Yes', 'No, but I will later'], D: ['No-show'], E: ['No, never', 'No, not now'], F: ['***'] };
  const want = { A: '< 1 year', B: 'Cambridge', C: 'No', D: 'No', E: 'No', F: '???' };
  await form('', `const l = ${JSON.stringify(lists)}; for (const k in l) { document.querySelector('main').append(drop('D' + k, 0, l[k]), el('<div class=field><label for=s'+k+'>S'+k+'</label><select id=s'+k+'><option>Select one</option>'+l[k].map(o => '<option>'+o+'</option>').join('')+'</select></div>')) }`);
  const r = await h.fill(Object.fromEntries(Object.entries(want).flatMap(([k, v]) => [[`D${k}`, v], [`S${k}`, v]])));
  assert.deepEqual(r.filled, []); assert.equal(r.problems.length, 12);
});
test('exact choices still work when another one looks alike', async () => {
  await form('', `document.querySelector('main').append(drop('Years', 0, ['< 1 year', '> 1 year']), drop('Car', 0, ['Yes, I do', 'No, I do not']))`);
  assert.deepEqual((await h.fill({ Years: '> 1 year', Car: 'No' })).problems, []);
  assert.equal(await value('Years'), '> 1 year'); assert.equal(await value('Car'), 'No, I do not');
});
