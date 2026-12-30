// Applying with a model on this computer, with a pretend model server in place of Ollama and LM Studio.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { start } from './fake-workday.js';

process.env.OPENSUBMIT_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'opensubmit-local-'));
process.env.OPENSUBMIT_HEADLESS = '1';
process.env.OPENSUBMIT_THINK_LIMIT_MS = '300';
const { findModel, askModel, applyLocally } = await import('../src/local.js');
const { Harness } = await import('../src/harness.js');
const store = await import('../src/store.js');

const KNOWN = [[/worked here/, 'No'], [/^Skills/, 'Python; SQL'], [/languages/, 'Python; Java'], [/Why do you/, 'I built tools in Python.']];
const reply = (prompt) => {
  const list = /QUESTIONS:\n(.*)$/s.exec(prompt);
  if (!list) return { hello: 'you' };
  return { answers: JSON.parse(list[1]).map((q) => { const k = KNOWN.find(([re]) => re.test(q.question)); return { n: q.n, known: Boolean(k), answer: k ? k[1] : '' }; }) };
};
const seen = [];
const model = (kind, ids) => new Promise((done) => {
  const s = http.createServer(async (q, a) => {
    if (q.url === '/v1/models') return a.end(JSON.stringify({ data: ids.map((id) => ({ id })) }));
    if (q.url === '/api/version') { a.statusCode = kind === 'ollama' ? 200 : 404; return a.end(kind === 'ollama' ? '{"version":"1"}' : '{}'); }
    let b = ''; for await (const x of q) b += x;
    b = JSON.parse(b); seen.push({ url: q.url, body: b });
    if (/thinking/.test(b.model)) { const t = setInterval(() => a.write(`${JSON.stringify({ message: { thinking: 'hmm ' } })}\n`), 50); q.socket.on('close', () => clearInterval(t)); return; }
    const text = JSON.stringify(reply(b.messages.at(-1).content));
    // Cut in odd places, the way real servers do.
    for (let i = 0; i < text.length; i += 7) {
      const c = text.slice(i, i + 7);
      const line = kind === 'ollama' ? `${JSON.stringify({ message: { content: c } })}\n` : `data: ${JSON.stringify({ choices: [{ delta: { content: c } }] })}\n\n`;
      a.write(line.slice(0, 5)); a.write(line.slice(5));
    }
    a.end(kind === 'ollama' ? '{"done":true}\n' : 'data: [DONE]\n\n');
  }).listen(0, '127.0.0.1', () => done({ url: `http://127.0.0.1:${s.address().port}/v1`, stop: () => { s.closeAllConnections(); s.close(); } }));
});

let ollama; let studio; let site;
before(async () => { [ollama, studio, site] = await Promise.all([model('ollama', ['big-thinking', 'nomic-embed', 'small']), model('studio', ['small']), start()]); });
after(() => { [ollama, studio, site].forEach((s) => s.stop()); fs.rmSync(process.env.OPENSUBMIT_HOME, { recursive: true, force: true }); });

test('picks a model that answers right away, and never an embedding model', async () => {
  const m = await findModel({ url: ollama.url });
  assert.equal(m.model, 'small'); assert.equal(m.ollama, true); assert.deepEqual(m.ids, ['big-thinking', 'small']);
  await assert.rejects(findModel({ url: ollama.url, model: 'nope' }), /has no "nope"/);
});
test('reads streamed answers from Ollama and from LM Studio or llama.cpp', async () => {
  for (const s of [ollama, studio]) assert.deepEqual(await askModel(await findModel({ url: s.url }), 'x', 'y', {}), { hello: 'you' });
  assert.deepEqual(seen.slice(-2).map((r) => r.url), ['/api/chat', '/v1/chat/completions']);
  assert.equal(seen.at(-2).body.think, false);
});
test('a model that only thinks is stopped with a clear message', async () => {
  await assert.rejects(askModel(await findModel({ url: ollama.url, model: 'big-thinking' }), 'x', 'y', {}), /thinks for minutes/);
});
test('a whole application with a local model', async () => {
  store.saveProfile({ first_name: 'Asha', last_name: 'Rao', email: 'a@example.com', phone: '4125550100', work: [{ title: 'Engineer', company: 'Acme', from: '06/2026', to: '08/2026' }], education: [{ school: 'CMU', degree: 'Masters' }] });
  const h = new Harness(); const before = seen.length; const asked = [];
  const person = [[/Press Enter to use/, ''], [/hear about/, 'Job Board > LinkedIn'], [/sponsorship/, 'No'], [/Gender/, 'Decline to say'], [/boxes below/, '3']];
  const ask = async (q) => { asked.push(q); if (/press Submit there/.test(q)) { await h.page.click('text="Submit"'); return ''; } return (person.find(([re]) => re.test(q)) || [0, ''])[1]; };
  await applyLocally(`${site.url}/open/job/7`, { url: ollama.url, harness: h, say: () => {}, ask });
  const [r] = store.listApplications(); assert.equal(r.status, 'submitted');
  const all = Object.fromEntries(Object.values(r.pages).flat().map((f) => [f.question, f]));
  assert.equal(all['Skills'].answer, 'Python; SQL'); assert.equal(all['Which languages do you use?'].answer, 'Python; Java');
  assert.equal(all['Why do you want this job?'].answered_by, 'your AI');
  const visa = Object.values(all).find((f) => /sponsorship/.test(f.question)); assert.equal(visa.answer, 'No'); assert.equal(visa.answered_by, 'you');
  assert.ok(asked.some((q) => /sponsorship/.test(q)));
  assert.doesNotMatch(JSON.stringify(seen.slice(before).map((s) => s.body.messages.at(-1).content.split('QUESTIONS:')[1])), /sponsorship|Gender|disability/, 'the model is never shown the questions only the person can answer');
});
