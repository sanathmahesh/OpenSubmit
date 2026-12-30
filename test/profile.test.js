import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'opensubmit-profile-'));
process.env.OPENSUBMIT_HOME = dir;
const { readResume, cleanPath } = await import('../src/resume.js');
const { checkProfile, profileSaver, describeProfile } = await import('../src/profile.js');
const { loadProfile } = await import('../src/store.js');
const at = (n) => path.join(import.meta.dirname, 'fixtures', n);
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

const good = () => ({
  first_name: 'Asha', last_name: 'Rao', email: 'asha.rao@example.com', phone: '412-555-0100', linkedin: 'linkedin.com/in/asha-rao-example', resume: at('resume.pdf'),
  work: [{ title: 'Software Engineer Intern', company: 'Acme Robotics', location: 'Pittsburgh, PA', from: '05/2026', to: '08/2026', description: '- Built a scheduling service in Go that cut dispatch time by 30%' }],
  education: [{ school: 'Carnegie Mellon University', from: '2025', to: '2026' }],
});

for (const f of ['resume.pdf', 'resume.docx']) {
  test(`reads the words and hidden links in ${f}`, async () => {
    const r = await readResume(at(f));
    assert.match(r.text, /Asha Rao/);
    assert.match(r.text, /cut dispatch time by 30%/);
    assert.ok(r.links.includes('https://www.linkedin.com/in/asha-rao-example'));
  });
}

test('says so when a resume cannot be read', async () => {
  await assert.rejects(readResume(at('scan.pdf')), /scan or a picture/);
  await assert.rejects(readResume(at('nope.pdf')), /No file/);
  const odd = path.join(dir, 'resume.pages'); fs.writeFileSync(odd, 'x');
  await assert.rejects(readResume(odd), /Save the resume as a PDF/);
  const broken = path.join(dir, 'broken.docx'); fs.writeFileSync(broken, 'not a zip');
  await assert.rejects(readResume(broken), /Could not read broken\.docx/);
});

test('takes paths the way a terminal pastes them', () => {
  assert.equal(cleanPath("'/tmp/a b.pdf' "), path.resolve('/tmp/a b.pdf'));
  assert.equal(cleanPath('~/cv.pdf'), path.join(os.homedir(), 'cv.pdf'));
  if (process.platform !== 'win32') assert.equal(cleanPath('/tmp/a\\ b\\(1\\).pdf'), '/tmp/a b(1).pdf');
});

test('a profile that matches the resume has nothing to flag', async () => {
  const r = await checkProfile(good());
  assert.deepEqual(r.problems, []); assert.deepEqual(r.not_in_resume, []);
});

test('points out anything the resume does not say', async () => {
  const p = good();
  p.work[0].from = '04/2026'; p.work[0].title = 'Senior Software Engineer'; p.work[0].description = 'Led a team of 12 engineers';
  p.education[0].gpa = '4.0';
  const { not_in_resume: n } = await checkProfile(p);
  assert.equal(n.length, 4, n.join('\n'));
});

test('a month the resume never gave is flagged', async () => {
  const p = good(); p.work.push({ title: 'Teaching Assistant', company: 'Monash University', from: '01/2023', to: '' });
  assert.deepEqual((await checkProfile(p)).not_in_resume, ['work 2 from: "01/2023"']);
});

test('refuses bad dates and things a profile must not hold', async () => {
  const p = { ...good(), gender: 'x', password: 'x' }; p.work[0].to = 'Present';
  const { problems, profile } = await checkProfile(p);
  assert.equal(problems.length, 3, problems.join('\n'));
  assert.ok(!('password' in profile) && !('gender' in profile));
});

test('nothing is saved until the person has seen that exact profile', async () => {
  const save = profileSaver();
  assert.equal((await save({ user_checked: true })).saved, false);
  assert.equal((await save({ profile: good(), user_checked: true })).saved, false); // claiming it was checked is not enough
  const other = good(); other.first_name = 'Someone';
  assert.equal((await save({ profile: other, user_checked: true })).saved, false);
  assert.equal(loadProfile(), null);
  assert.equal((await save({ profile: other, user_checked: true })).saved, true);
  assert.equal(loadProfile().first_name, 'Someone');
});

test('a small change keeps the rest', async () => {
  const save = profileSaver();
  assert.match((await save({ profile: { phone: '4125550199' } })).show_user, /4125550199/);
  await save({ user_checked: true });
  assert.equal(loadProfile().phone, '4125550199'); assert.equal(loadProfile().work.length, 1);
  assert.match(describeProfile(loadProfile()), /Acme Robotics/);
});
