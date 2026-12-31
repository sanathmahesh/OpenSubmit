// What happens when the built-in way gets stuck: false alarms, broken site help, and the AI taking over.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

process.env.OPENSUBMIT_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'opensubmit-backup-'));
process.env.OPENSUBMIT_HEADLESS = '1';
const { Harness, NEXT, FINAL } = await import('../src/harness.js');
const { look, act, photo } = await import('../src/guide.js');
const { withLearned, fillLearned, autofillLearned } = await import('../src/learn.js');
const store = await import('../src/store.js');
const resume = path.join(process.env.OPENSUBMIT_HOME, 'asha-resume.pdf');
let site; let h; let s; let html = '';
const basics = '<h1>Engineer</h1><form id=f><p><label for=a>First name *</label><input id=a required></p><p><label for=b>Last name *</label><input id=b required></p><p><label for=c>Email *</label><input id=c required></p><p><label for=r>Resume</label><input id=r type=file></p>';
const open = async (body, script = '') => { html = `<!doctype html><meta charset=utf-8><title>Engineer</title>${body}<script>${script}</script>`; return withLearned(h, await h.open(`${site}/${Math.random()}`)); };
const find = (v, name) => { const t = (v.now || v).things.find((x) => x.name === name); assert.ok(t, `${name} is listed`); return t.n; };

before(async () => {
  fs.writeFileSync(resume, '%PDF-1.4 test');
  store.saveProfile({ first_name: 'Asha', last_name: 'Rao', email: 'asha@example.com', city: 'Pittsburgh', state: 'Pennsylvania', country: 'United States', resume });
  s = http.createServer((q, a) => { a.setHeader('content-type', 'text/html'); const [now, later] = html.split('<!--slow-->'); if (later && q.url.endsWith('apply')) { a.write(now); setTimeout(() => a.end(later), 2500); } else a.end(html); });
  await new Promise((r) => { s.listen(0, '127.0.0.1', r); }); site = `http://127.0.0.1:${s.address().port}`;
  h = new Harness();
});
after(async () => { await h.close(); s.closeAllConnections(); s.close(); fs.rmSync(process.env.OPENSUBMIT_HOME, { recursive: true, force: true }); });

test('a question about earlier applications is not taken for news, and real news still stops', async () => {
  assert.equal((await open(`${basics}<p><label for=q>Have you previously applied to Acme? *</label><input id=q required></p></form>`)).state, 'form');
  assert.equal((await open(`${basics}<p>We are no longer accepting applications by email.</p></form>`)).state, 'form');
  assert.equal((await open('<h1>Engineer</h1><p>You have already applied for this job.</p>')).state, 'already_applied');
  assert.equal((await open(`${basics}</form><p>You previously applied for this job.</p>`)).state, 'already_applied');
  assert.equal((await open('<h1>Page not found</h1><p>The page you requested was not found</p>')).state, 'closed');
});

test('a CAPTCHA on a form is left for the person, and Submit waits for it', async () => {
  const frame = '<iframe title=reCAPTCHA src="about:blank#recaptcha" width=300 height=80></iframe><textarea name=g-recaptcha-response style="display:none"></textarea>';
  const v = await open(`${basics}${frame}<button>Submit</button></form>`);
  assert.equal(v.state, 'form'); assert.match(v.captcha, /user does the CAPTCHA/);
  await h.autofill(); assert.equal(await h.page.inputValue('#a'), 'Asha');
  store.saveConfig({ auto_submit: true });
  assert.match((await h.submit()).why.join(' | '), /captcha/);
  await h.page.evaluate(() => { document.querySelector('textarea').value = 'solved'; });
  assert.doesNotMatch((await h.reasonsToStop(await h.scan())).join(' | '), /captcha/);
  store.saveConfig({ auto_submit: false });
  assert.equal((await open(`<h1>Check</h1>${frame}`)).state, 'captcha');
});

test('a form that is still arriving is not taken for the whole form', async () => {
  html = `<!doctype html><meta charset=utf-8><title>Engineer</title><div id=x>${basics}<!--slow--><p><label for=l>Last question *</label><input id=l required></p></form></div><script>if (!/apply$/.test(location.pathname)) x.innerHTML = '<h1>Engineer</h1><p>About the job</p><a href="/slow/apply">Apply</a>';</script>`;
  const v = await h.open(`${site}/slow`);
  assert.equal(v.state, 'form'); assert.ok(v.questions.some((q) => q.id === 'Last question'));
});

test('a portfolio password on a form stays with the person, and the AI never sees it', async () => {
  const v = await open(`${basics}<p><label for=p>Password for your portfolio, if it has one *</label><input id=p required value=hunter2></p></form>`);
  assert.equal(v.state, 'form'); assert.deepEqual(v.left_to_the_user, ['Password for your portfolio, if it has one']);
  const l = await look(h); assert.doesNotMatch(JSON.stringify([v, l]), /hunter2/);
  assert.equal((await act(h, { n: find(l, 'Password for your portfolio, if it has one'), text: 'x' })).done, false);
  h.keep(await h.scan()); assert.doesNotMatch(fs.readFileSync(path.join(h.log.dir, fs.readdirSync(h.log.dir).find((f) => /json$/.test(f))), 'utf8'), /hunter2/);
  await h.page.evaluate(() => { document.querySelector('#p').value = ''; });
  assert.match((await h.reasonsToStop(await h.scan())).join(' | '), /password box is left/);
  await open(`${basics}<p><label for=p>Access code for your portfolio</label><input id=p value=hunter2></p></form>`);
  assert.ok(await photo(h)); assert.ok(await h.page.evaluate(() => Boolean(document.querySelector('#p').closest('[data-opensubmit-private]')))); // blacked out in pictures
  assert.equal((await open(`${basics}<p><label for=p>Password</label><input id=p></p></form>`)).state, 'login');
});

test('a lone tick box keeps the words of its question', async () => {
  const v = await open(`${basics}<fieldset><legend>I agree to binding arbitration *</legend><label><input type=checkbox>Confirm</label></fieldset></form>`);
  const q = v.questions.find((x) => x.type === 'checkbox');
  assert.deepEqual([q.id, q.required, q.ask_user], ['I agree to binding arbitration: Confirm', true, true]);
});

test('help for a site that breaks does not stop the page from being read', async () => {
  await open(`${basics}</form>`, "const q = Document.prototype.querySelectorAll; document.querySelectorAll = function (s) { if (/ashby|select__control/.test(s)) throw new Error('changed'); return q.call(this, s); }");
  assert.equal((await h.questions()).state, 'form'); assert.ok(h.broke.size);
  assert.deepEqual((await h.autofill()).problems, []);
});

test('rows of buttons are listed and filled on a site nobody has seen, with the same rules', async () => {
  const row = (q) => `<div><p>${q}</p><div><button type=button>Yes</button><button type=button>No</button></div></div>`;
  const v = await open(`${basics}${row('Can you work weekends?')}${row('Do you need visa sponsorship?')}</form>`, "document.querySelectorAll('button').forEach(b=>b.onclick=()=>[...b.parentElement.children].forEach(x=>x.setAttribute('aria-pressed',x===b)))");
  const q = Object.fromEntries(v.questions.map((x) => [x.id, x]));
  assert.deepEqual(q['Can you work weekends?'].options, ['Yes', 'No']); assert.equal(q['Do you need visa sponsorship?'].ask_user, true);
  const r = await fillLearned(h, { 'Can you work weekends?': 'Yes', 'Do you need visa sponsorship?': 'No' });
  assert.deepEqual([r.filled, r.ask_user], [['Can you work weekends?'], ['Do you need visa sponsorship?']]);
});

test('a location box that only takes a suggestion is filled the first time', async () => {
  await open(`${basics}<div><label for=l>Current location *</label><input id=l required><div id=s></div></div></form>`,
    "let ok='';l.oninput=()=>{ok='';s.innerHTML='';if(l.value==='Pittsburgh')['Pittsburgh, PA, USA','Pittsburgh, ND, USA'].forEach(t=>{const d=document.createElement('div');d.textContent=t;d.style.cursor='pointer';d.onmousedown=e=>e.preventDefault();d.onclick=()=>{ok=l.value=t;s.innerHTML=''};s.append(d)})};l.onblur=()=>{if(!ok)l.value=''}");
  const r = await autofillLearned(h);
  assert.deepEqual(r.problems, []); assert.equal(await h.page.inputValue('#l'), 'Pittsburgh, PA, USA');
});

test('a location list that only knows countries gets the country', async () => {
  await open(`${basics}<div><label for=l>Location *</label><div class=select__control><input id=l role=combobox class=select__input required></div><div id=s></div></div></form>`,
    "l.oninput=()=>{s.innerHTML='';if(/^united/i.test(l.value)){const o=document.createElement('div');o.className='select__option';o.textContent='United States';o.onclick=()=>{const v=document.createElement('span');v.className='select__single-value';v.textContent='United States';l.before(v);l.value='';s.innerHTML=''};s.append(o)}}");
  const r = await h.autofill(); assert.deepEqual(r.problems, []); assert.ok(r.filled.includes('Location'));
});

test('the resume goes in through a file window, and nothing else does', async () => {
  await open(`<h1>Engineer</h1><p><label for=a>First name *</label><input id=a></p><p>Resume *</p><button type=button id=u>Upload</button><p>Cover letter</p><button type=button id=w>Browse</button><span id=o></span>`,
    "u.onclick=w.onclick=()=>{const i=document.createElement('input');i.type='file';i.onchange=()=>o.textContent=i.files[0].name;i.click()}");
  let l = await look(h);
  assert.equal((await act(h, { n: find(l, 'Upload'), text: '/etc/passwd' })).done, false);
  l = await look(h); assert.equal((await act(h, { n: find(l, 'Browse'), text: 'resume' })).done, false);
  l = await look(h); const r = await act(h, { n: find(l, 'Upload'), text: 'resume' });
  assert.equal(r.done, true, r.why); assert.equal(await h.page.innerText('#o'), 'asha-resume.pdf');
});

test('a list may show less than what was picked, but never something else', async () => {
  const list = (shows) => `document.querySelector('#d').onclick=()=>{const b=document.createElement('div');b.setAttribute('role','listbox');['Canada +1','France +33'].forEach(t=>{const o=document.createElement('div');o.setAttribute('role','option');o.textContent=t;o.style.padding='9px';o.onclick=()=>{d.textContent=${shows};b.remove()};b.append(o)});d.after(b)}`;
  const page = `${basics}<p id=t>Dialing code</p><div role=combobox aria-labelledby=t id=d style="padding:9px;border:1px solid">Select...</div></form>`;
  await open(page, list("t.split(' ')[1]")); assert.deepEqual((await h.fill({ 'Dialing code': 'France +33' })).filled, ['Dialing code']);
  await open(page, list("'+44'")); assert.equal((await h.fill({ 'Dialing code': 'France +33' })).problems[0].page_says, '+44');
});

test('a covered box is clicked itself, never the button lying over it', async () => {
  await open(`${basics}<div style="position:relative;width:200px;height:40px"><input id=k style="width:200px;height:40px"><div role=button id=over style="position:absolute;inset:0"></div></div></form>`,
    "window.hits=[];k.onclick=()=>hits.push('box');over.onclick=()=>hits.push('over')");
  await h.clickOn(h.page.locator('#k')); assert.deepEqual(await h.page.evaluate(() => window.hits), ['box']);
});

test('next page in other languages, and never a word that sends', () => {
  const next = new RegExp(NEXT, 'i');
  for (const w of ['Weiter', 'Suivant', 'Siguiente', 'Avanti', '次へ']) assert.ok(next.test(w) && !FINAL.test(w), w);
  for (const w of ['Absenden', 'Senden', 'Envoyer', 'Soumettre ma candidature', 'Enviar', 'Bewerbung absenden', '提交']) assert.ok(FINAL.test(w) && !next.test(w), w);
  for (const w of ['Bewerben', 'Postuler', 'Weiter und absenden', 'Continuar y enviar']) assert.ok(!next.test(w), w);
});

test('a picture of the page is given on request, but never of a sign-in page', async () => {
  await open(`${basics}</form>`); assert.ok((await photo(h)).length > 1000);
  await open('<h1>Sign in</h1><input type=password>'); assert.equal(await photo(h), null);
});
