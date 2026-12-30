// Asking once: a job waits for an answer while others go on, and the answer is kept.
import test, { beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.OPENSUBMIT_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'opensubmit-facts-'));
const { askLater, answerQuestion, facts, forgetFact, needsProof, openQuestions, saveAnswers } = await import('../src/facts.js');
const { batchReport, finishJob, nextJob, putAside } = await import('../src/jobs/batch.js');
const { saveSearch } = await import('../src/jobs/search.js');
const { write } = await import('../src/jobs/files.js');
const store = await import('../src/store.js');
const RN = 'Do you have an active RN license?';
const dir = path.join(process.env.OPENSUBMIT_HOME, 'jobs');
beforeEach(() => { fs.rmSync(process.env.OPENSUBMIT_HOME, { recursive: true, force: true }); store.saveProfile({ first_name: 'Asha', last_name: 'Rao', email: 'a@example.com', work: [{ title: 'Aide', company: 'Acme' }] }); });
after(() => fs.rmSync(process.env.OPENSUBMIT_HOME, { recursive: true, force: true }));

test('one question holds several jobs, and is never asked again', () => {
  const a = askLater({ url: 'https://a.com/1', title: 'Nurse A', questions: [RN] }); askLater({ url: 'https://b.com/2', title: 'Nurse B', questions: ['do you have an active RN license'] });
  const [q] = openQuestions(); assert.equal(openQuestions().length, 1); assert.deepEqual(q.for, ['Nurse A', 'Nurse B']); assert.equal(q.id, a.waiting[0].id);
  const r = saveAnswers({ [q.id]: 'Yes, Pennsylvania, until 2028', made_up: 'x', __proto__x: 'y' });
  assert.equal(r.saved, 1); assert.deepEqual(r.no_such_question, ['made_up', '__proto__x']); assert.deepEqual(r.ready.map((j) => j.title), ['Nurse A', 'Nurse B']);
  assert.equal(facts()[0].answer, 'Yes, Pennsylvania, until 2028');
  assert.deepEqual(askLater({ url: 'https://c.com/3', questions: [RN] }).already_known, [{ question: RN, answer: 'Yes, Pennsylvania, until 2028' }]);
  assert.equal(forgetFact(RN), true); assert.deepEqual(facts(), []);
});

test('personal answers and codes are never put aside, and visa or pay answers stay with one job', () => {
  const r = askLater({ url: 'https://a.com/1', questions: ['What is your gender?', 'What is your password?', 'What salary do you want?', 'Have you worked at our hospital?'] });
  assert.equal(r.not_saved.length, 2); assert.equal(r.waiting.length, 2);
  askLater({ url: 'https://b.com/2', questions: ['What salary do you want?'] }); assert.equal(openQuestions().length, 3);
  assert.deepEqual(answerQuestion(r.waiting[0].id, '100000').ready, []); // one more to go
  assert.equal(answerQuestion(r.waiting[1].id, 'No').ready.length, 1);
  assert.deepEqual(facts(), []); assert.equal(openQuestions().length, 1);
  assert.equal(fs.existsSync(path.join(dir, 'facts.json')), false);
});

test('a license is never claimed without the profile or the person', () => {
  assert.equal(needsProof(RN, 'Yes'), true); assert.equal(needsProof(RN, 'No'), false); assert.equal(needsProof('Certifications', 'BLS'), true); assert.equal(needsProof('Favourite tool', 'Git'), false);
  askLater({ url: 'https://a.com/1', questions: [RN] }); answerQuestion(openQuestions()[0].id, 'Yes');
  assert.equal(needsProof('Current RN licensure?', 'Yes'), false); assert.equal(needsProof('Do you hold a CDL license?', 'Yes'), true);
});

test('a waiting job costs no slot, blocks its twin, and comes back first once answered', async () => {
  saveSearch({ titles: ['Nurse'], daily_cap: 2 });
  const now = Date.now();
  const job = (id, company) => ({ id, title: 'Nurse', company, url: `https://jobs.lever.co/${id}/1`, urls: [`https://jobs.lever.co/${id}/1`], description: 'Nurse work', sources: ['lever'], direct: true, seen: now, first_seen: now, posted: now });
  write('jobs.json', Object.fromEntries([job('a', 'A'), job('a2', 'A'), job('b', 'B'), job('c', 'C')].map((j) => [j.id, j])));
  const one = await nextJob(); assert.equal(one.state, 'apply', JSON.stringify(one)); assert.equal(one.left_today, 1);
  askLater({ url: one.job.url, title: 'Nurse', questions: [RN] }); assert.equal(putAside(one.job.url), true);
  const two = await nextJob(); assert.equal(two.state, 'apply'); assert.equal(two.left_today, 1); assert.notEqual(two.job.company, one.job.company); assert.equal(two.questions_waiting.length, 1);
  finishJob({ id: two.job.id, result: 'skipped' });
  assert.equal(batchReport().jobs.find((j) => j.id === one.job.id).state, 'waiting');
  answerQuestion(openQuestions()[0].id, 'Yes');
  const back = await nextJob(); assert.equal(back.resumed, true); assert.equal(back.job.id, one.job.id); assert.deepEqual(back.answers, { [RN]: 'Yes' }); assert.equal(back.questions_waiting, undefined);
  finishJob({ id: back.job.id, result: 'ready' });
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'questions.json'))), {}); assert.equal(facts().length, 1);
});

test('an answer typed on the tracker page is kept, and lets the job go on', async () => {
  const { startTracker } = await import('../src/tracker/server.js'); const t = await startTracker();
  try {
    askLater({ url: 'https://a.com/1', title: 'Nurse', questions: [RN] });
    const call = async (p, body, key) => (await fetch(`http://${t.host}${p}`, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...(key ? { 'x-opensubmit-key': key } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) })).json();
    const { key } = await call('/api/start', { link: t.link().split('#')[1] });
    const list = await call('/api/list', null, key); assert.equal(list.can_answer, true); assert.equal(list.questions[0].question, RN);
    assert.equal((await call('/api/answer', { id: list.questions[0].id, value: 'Yes' }, key)).saved, true);
    assert.deepEqual((await call('/api/list', null, key)).questions, []); assert.equal(facts()[0].answer, 'Yes');
  } finally { t.stop(); }
});
