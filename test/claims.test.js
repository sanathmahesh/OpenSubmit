import test from 'node:test';
import assert from 'node:assert/strict';
import { checkLine, checkHope } from '../src/tailor/claims.js';

const ok = (text, from, o) => assert.deepEqual(checkLine(text, from, o), [], text);
const bad = (text, from, re, o) => { const r = checkLine(text, from, o); assert.ok(r.length, `should be refused: ${text}`); if (re) assert.match(r.join(' | '), re); };
const API = 'Built a Python API for 12 internal teams, cutting report time by 40% and errors by 10%';

test('honest rewording passes', () => {
  ok(API, API);
  ok('Developed a Python API used by 12 internal teams'.replace('used by', 'for'), API);
  ok('Cut report time by 40% and errors by 10% by building a Python API for 12 internal teams', API);
  ok('Reduced errors by 10% with a Python API', API);
  ok('Deployed services on Kubernetes', 'Deployed services on k8s');
  ok('Trained machine learning models in Python', 'Trained ML models in Python');
  ok('Languages: Go, Python, Java', 'Languages: Python, Java, Go');
  ok('Saved $2 million', 'Saved $2M');
  ok('Mentored three interns', 'Mentored 3 interns');
});

test('new skills, numbers and seniority are caught', () => {
  bad('Built a Python and Kubernetes API for 12 internal teams', API, /Kubernetes/);
  bad('Built a scalable Python API', API, /scalable/);
  bad('Built a Python API for 120 internal teams', API, /120/);
  bad('Led development of a Python API', API, /Led/);
  bad('Built a Python API for all internal teams', API, /all/);
  bad('Built the IT API', 'Built the API and shipped it', /IT/);
  bad('Built services in Go', 'Built services that go live weekly', /Go/);
  bad('Cut costs by $3M', 'Cut costs by $3K');
});

test('true words put together to say something false are caught', () => {
  bad('Cut errors by 40%', API, /something else/);
  bad('Built a Python API for 12 errors', API, /something else/);
  bad('Raised uptime from 99 to 95', 'Raised uptime from 95 to 99', /order/);
  bad('Led migration supported by platform team', 'Supported migration led by platform team', /starts with/);
  bad('Trained 5 staff', 'Attended training for 5 staff', /starts with/);
});

test('leaving out a word that makes the claim smaller is caught', () => {
  bad('Built a billing service', 'Helped build a billing service', /Helped/);
  ok('Assisted building a billing service'.replace('Assisted', 'Helped'), 'Helped build a billing service');
  bad('Cut costs by 40%', 'Cut costs by up to 40%', /up/);
  bad('Migrated to AWS', 'Planned and migrated to AWS', /Planned/);
  bad('Built an app', 'Built an app with a team of 4', /team/);
  bad('Shipped the feature', 'Shipped the feature without tests', /not/);
  bad('Rust, Python', 'Familiar with Rust, Python');
  bad('Expert: Rust. Familiar: Python', 'Expert: Python. Familiar: Rust', /levels/);
});

test('hidden characters and padding are refused', () => {
  bad('Built a Python\u200b API', API, /hidden/);
  bad(`${API} ${'Python '.repeat(30)}`, API, /longer/);
});

test('a cover letter can say why, but not claim anything new', () => {
  const post = 'Acme is hiring a Test Engineer to build payment systems with Kubernetes. We value 5 years of experience.';
  for (const s of ["I'd like to help build payment systems at Acme.", 'I am excited about this role.', 'Thank you for your time.']) assert.deepEqual(checkHope(s, post), [], s);
  for (const s of ['I have built payment systems with Kubernetes.', 'I bring 5 years of experience.', 'Payment systems match my background.', "I'd love to use Haskell at Acme.", 'I am a Kubernetes engineer.', 'As I built payment systems, I want this job.']) assert.ok(checkHope(s, post).length, s);
});
