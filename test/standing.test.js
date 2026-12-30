// Answers given once are reused only when a question clearly asks the same thing.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'opensubmit-standing-'));
process.env.OPENSUBMIT_HOME = dir;
const { QUESTIONS, loadStanding, saveStanding, standingAnswer, standingConsent } = await import('../src/standing.js');
const { needsPerson } = await import('../src/rules.js');
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const SKIP = "I don't want to answer";
const me = { country: 'United States', work_authorization: 'Yes', sponsorship: 'Yes', relocation: 'Yes', salary: '120000', background_check: 'Yes', over_18: 'Yes', gender: 'Woman', race: 'Asian', hispanic: 'No', disability: 'No', veteran: 'I am not a veteran' };
const yn = (label, more) => ({ label, type: 'choice', options: ['Yes', 'No'], ...more });
const pick = (label, options, more) => ({ label, type: 'select', options, ...more });
const is = (want, list, saved = me) => assert.deepEqual(list.filter((f) => standingAnswer(f, saved) !== want).map((f) => [f.label, standingAnswer(f, saved)]), []);

test('saved privately, and only real answers are kept', () => {
  assert.deepEqual(loadStanding(), {});
  fs.writeFileSync(path.join(dir, 'standing.json'), '{}', { mode: 0o644 });
  saveStanding({ ...me, gender: 'Something else', race: '', password: 'x' });
  const { gender, race, ...rest } = me;
  assert.deepEqual(loadStanding(), rest);
  if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(dir, 'standing.json')).mode & 0o777, 0o600);
  assert.equal(standingAnswer(yn('Are you legally authorized to work in the United States?')), 'Yes');
  assert.deepEqual(fs.readdirSync(dir), ['standing.json']);
  assert.ok(QUESTIONS.every((q) => q.key && q.ask));
});
test('the usual wordings are covered', () => {
  is('Yes', [yn('Are you legally authorized to work in the United States?'), yn('Are you authorized to work in the U.S.?'), yn('Are you legally authorised to work in the US'), yn('Are you eligible to work in the USA?'), yn('Are you legally authorized to work in the country in which this job is located?'),
    yn('Do you have the legal right to work in the United States of America?'), yn('Will you now or in the future require sponsorship for employment visa status?'), yn('Will you now or in the future require sponsorship for employment visa status (e.g., H-1B visa status)?'),
    yn('Will you now, or in the future, require visa sponsorship to work in the United States?'), yn('Do you now or in the future require sponsorship?'), yn('Are you willing to relocate?'), yn('Would you be willing to relocate for this role?'), yn('Are you willing to undergo a background check?'),
    { label: 'Are you legally authorized to work in the United States?', type: 'dropdown' }]);
  is('120000', [{ label: 'Desired salary', type: 'text' }, { label: 'What are your salary expectations?', type: 'text' }, { label: 'Expected annual salary (USD)', type: 'text' }]);
});
test('anything more than the saved question goes to the person', () => is(undefined, [
  yn('Are you authorized to work in Canada?'), yn('Are you authorized to work in the US or Canada?'), yn('Are you legally authorized to work in the UK?'), yn('Are you authorized to work in the United States without sponsorship?'), yn('Are you authorized to work in the US for any employer?'),
  yn('Are you not authorized to work in the United States?'), yn('Are you eligible to work in the evenings?'), yn('Are you eligible to work overtime?'), yn('Are you a U.S. citizen?'), yn('Do you currently require sponsorship?'), yn('Will you require sponsorship in the future?'),
  yn('Can you work without visa sponsorship?'), yn('Will you now or in the future require sponsorship to work in Germany?'), yn('Will you not require sponsorship?'), yn('Do you need relocation assistance?'), yn('Are you willing to relocate to London, United Kingdom?'), yn('Are you willing to relocate or travel weekly?'),
  yn('Do you consent to a background check?'), yn('Are you willing to undergo a background check and a drug test?'), yn('Have you ever failed a background check?'), { label: 'I authorize a background check', type: 'checkbox' },
  yn('Are you legally authorized to work in the United States?', { section: 'Emergency contact' }), pick('Are you legally authorized to work in the United States?', ['Yes, any employer', 'Yes, current employer only', 'No']),
  ...['Current salary', 'Desired hourly rate', 'Minimum salary', 'Desired salary range', 'Desired salary (EUR)', 'Desired monthly salary', 'Is a salary of $90,000 acceptable?'].map((label) => ({ label, type: 'text' })), pick('Desired salary', ['$100k-$120k', '$120k-$140k']),
  yn('Do you identify as transgender?'), pick('Sexual orientation', ['Woman', 'Asian', 'Other']), pick('Sex assigned at birth', ['Male', 'Female']), pick('Sex', ['Male', 'Female']), yn('Are you'), yn('?'), { label: 'Gender', type: 'text' }, yn('Do you need an accommodation for a disability?'), yn('Are you the spouse of a protected veteran?'), yn('I agree to the terms'),
]));
test('"no" to sponsorship covers now and later, and "yes" to only one of them does not', () => {
  const f = yn('Do you currently require sponsorship?');
  assert.equal(standingAnswer(f, { ...me, sponsorship: 'No' }), 'No'); assert.equal(standingAnswer(f, me), undefined);
});
test('nothing saved means nothing answered', () => {
  is(undefined, [yn('Are you legally authorized to work in the United States?'), { label: 'Desired salary', type: 'text' }, pick('Gender', ['Male', 'Female'])], {});
  is(undefined, [yn('Are you legally authorized to work?')], { work_authorization: 'Yes' });
});

const RACE = ['Hispanic or Latino', 'White (Not Hispanic or Latino)', 'Asian (Not Hispanic or Latino)', 'Two or More Races (Not Hispanic or Latino)', 'Decline to self-identify'];
const DIS = ['Yes, I have a disability, or have had one in the past', 'No, I do not have a disability and have not had one in the past', 'I do not want to answer'];
const VET = ['I am not a protected veteran', 'I identify as one or more of the classifications of a protected veteran', 'I don’t wish to answer'];
test('personal answers become the exact choice on the site', () => {
  is('Female', [pick('Gender', ['Male', 'Female', 'Decline To Self Identify']), pick('What is your gender?', ['Male', 'Female'])]);
  is('Woman', [pick('Gender identity', ['Man', 'Woman', 'Non-binary'])]);
  is(RACE[2], [pick('Race/Ethnicity', RACE)]); is('Asian (United States of America)', [pick('Race', ['Asian (United States of America)', 'White (United States of America)'])]);
  is('No', [yn('Are you Hispanic or Latino?'), yn('Are you a protected veteran?'), yn('Hispanic/Latino')]);
  is('Not Hispanic or Latino', [pick('Ethnicity', ['Hispanic or Latino', 'Not Hispanic or Latino'])]);
  is(DIS[1], [pick('Disability Status', DIS), pick('Please check one of the boxes below:', DIS)]);
  is(VET[0], [pick('Veteran Status', VET), pick('Please select', VET)]);
});
test('personal answers: every kind of veteran, and Hispanic or Latino of any race', () => {
  const v = (veteran) => ({ ...me, veteran });
  is(VET[1], [pick('Veteran Status', VET)], v('I am a protected veteran')); is(VET[0], [pick('Veteran Status', VET)], v('I am a veteran, but not a protected veteran'));
  is('Yes', [yn('Are you a veteran?')], v('I am a veteran, but not a protected veteran')); is('No', [yn('Are you a protected veteran?')], v('I am a veteran, but not a protected veteran'));
  const four = ['I am not a veteran', 'I am a veteran, but not a protected veteran', 'I am a protected veteran']; for (const x of four) is(x, [pick('Veteran status', four)], v(x));
  is(RACE[0], [pick('Race/Ethnicity', RACE)], { ...me, hispanic: 'Yes' }); is(undefined, [pick('Race/Ethnicity', RACE)], { ...me, hispanic: undefined });
});
test('the wordings on a real Adobe form', () => {
  const ethnicity = ['American Indian or Alaska Native (Not Hispanic or Latino)', 'Asian (Not Hispanic or Latino)', 'Black or African American (Not Hispanic or Latino)', 'Hispanic or Latino', 'White (Not Hispanic or Latino)', 'Declined to State'].map((o) => `${o} (United States of America)`);
  const gender = ['Female', 'Male', 'Not declared'];
  const based = 'Are you of legal age to work in the country in which this position will be based?';
  is('Yes', [yn('Are you willing to submit a background check during the hiring process?'), yn(based)]);
  is('Female', [pick('Please select your gender.', gender)]); is(ethnicity[1], [pick('Please select your ethnicity.', ethnicity)]); is(ethnicity[3], [pick('Please select your ethnicity.', ethnicity)], { ...me, hispanic: 'Yes' });
  const no = { ...me, gender: SKIP, race: SKIP, hispanic: 'No' };
  is('Not declared', [pick('Please select your gender.', gender)], no); is(ethnicity[5], [pick('Please select your ethnicity.', ethnicity)], no);
  is(ethnicity[5], [pick('Please select your ethnicity.', ethnicity)], { ...no, hispanic: SKIP });
  is(undefined, [yn(based), yn('Are you at least 18 years of age?')], { ...me, over_18: undefined }); is(undefined, [yn(based)], { ...me, over_18: 'No' });
  is('No', [yn('Are you at least 18 years of age?'), yn('Are you 18 or older?')], { ...me, over_18: 'No' });
  // Having the right to work is not the same as having the papers at hand, and the last one is two questions.
  is(undefined, [yn('Are you at least 21 years of age?'), yn('If you are offered employment by Adobe, can you provide documentation establishing your identity and right to work in the country where this position will be based?'),
    yn('Are you able to work on a daily basis in the work location listed? If not, are you willing to relocate at your own expense?')]);
  assert.ok(needsPerson(based));
});
test('not wanting to answer is used only where the site offers it', () => {
  const no = Object.fromEntries(Object.entries(me).map(([k, v]) => [k, ['gender', 'race', 'hispanic', 'disability', 'veteran'].includes(k) ? SKIP : v]));
  is(DIS[2], [pick('Disability Status', DIS)], no); is(VET[2], [pick('Veteran Status', VET)], no);
  for (const o of ['Prefer not to say', 'I do not wish to answer', 'Decline To Self Identify', 'I choose not to disclose', "I don't wish to answer"]) is(o, [pick('Gender', ['Male', 'Female', o])], no);
  is(undefined, [pick('Gender', ['Male', 'Female']), pick('Gender', ['Male', 'Female', 'I prefer to self-identify'])], no);
});
test('no near matches: a missing choice goes to the person', () => is(undefined, [
  pick('Gender', ['Male', 'Other']), pick('Race', ['South Asian', 'East Asian', 'White']), pick('Race', ['White', 'Black or African American']), pick('Veteran Status', ['Disabled veteran', 'Recently separated veteran']), pick('Gender', ['Female', 'Woman']),
]));
test('every question it answers is one the AI may not answer', () => {
  for (const f of [yn('Are you legally authorized to work in the United States?'), yn('Are you willing to relocate?'), { label: 'Desired salary', type: 'text' }, pick('Gender', ['Male', 'Female']), pick('Please select', VET)]) { assert.ok(standingAnswer(f, me)); assert.ok(needsPerson(f)); }
});

const box = (label, more) => ({ label, type: 'checkbox', ...more });
const ok = { terms: 'Yes' };
const ticks = (want, list) => assert.deepEqual(list.filter((f) => standingConsent(f, ok) !== want).map((f) => [f.label, f.about]), []);
const POINTER = 'Check this box to confirm the statement above.'; const T = { section: 'Terms and Conditions' };
test('the standing OK covers ordinary terms, privacy notices and "my answers are true"', () => {
  ticks(true, [box('I agree to the terms and conditions'), box('Yes, I have read and consent to the terms and conditions'), box('I have read and understood the Privacy Notice'), box('I acknowledge the Adobe Candidate Privacy Policy.'),
    box('I have read the terms and conditions for employment with Adobe'), box("I agree to Adobe's Terms of Use and Privacy Policy"), box('I certify that the information provided in this application is true and complete to the best of my knowledge.'),
    box('I understand that false or misleading information may result in rejection of my application or termination of employment. My answers are true.'), box('I consent to the processing of my personal data for recruitment purposes'),
    box(POINTER, { ...T, about: 'I certify that the information I have provided is true and accurate.' }), box('I agree', { about: 'I have read the Candidate Privacy Notice.' })]);
  assert.equal(standingConsent(box('I agree to the terms and conditions'), {}), false); assert.equal(standingConsent(box('I agree to the terms and conditions'), { terms: 'No' }), false);
});
test('anything else still stops for the person', () => ticks(false, [
  box(POINTER, T), box('I agree'), box('I agree', T), box('I accept the statement above'),
  ...['I agree to the Mutual Arbitration Agreement', 'I agree to the terms and conditions, including binding arbitration', 'I agree to the terms and waive my right to a jury trial', 'I waive any class action', 'I accept the non-compete terms', 'I agree to the non-solicitation terms',
    'I agree to the privacy policy and to receive marketing emails', 'I agree to the terms and to text messages', 'Join our talent community. I accept the privacy policy.', 'Use my personal data for future opportunities', 'Keep my personal information on file',
    'I consent to a background check', 'I authorize a consumer report under these terms', 'I consent to a credit check', 'I agree that my electronic signature is binding and my answers are true', 'My answers are true. You may contact my former employers.',
    'I do not agree to the terms', 'I agree to the terms and to employment at will', 'I agree to share my personal data with third parties', 'I agree to the terms and to be photographed', 'I accept the terms of the Equity Plan', 'I confirm it is true that I am a protected veteran', 'I confirm it is true that I am legally authorized to work',
    'I agree to the terms: https://example.com', 'I agree to the terms ... and the rest'].map((l) => box(l)),
  box(POINTER, { ...T, about: 'Any dispute is settled by binding arbitration. My answers are true.' }), box('I agree to the terms', { about: `${'I agree to the terms. '.repeat(200)}` }), box('I agree to the terms', { section: 'Arbitration Agreement' }),
  { label: 'I agree to the terms and conditions', type: 'choice', options: ['Yes', 'No'] }, { label: 'I agree to the terms and conditions', type: 'text' }, box(''),
]));
test('invisible characters do not hide an unusual term', () => ticks(false, [box('I agree to the terms and arbi\u200btration'), box('I agree to the terms and \u0430rbitration'), box('I agree to the terms and \u0410rbitration'), box('I agree to the terms and Bylaws')]));

// The whole text of the box on Adobe's real Workday form, 2026-12-30.
const ADOBE = "Terms and Conditions Adobe will collect , use and retain your information to fulfill its legitimate business interests in recruiting new talent and, at your request, to consider you for a contract of employment. In order to do this, Adobe will disclose your information, including with other Adobe companies and providers of IT systems and other vendors; some of whom will be in other countries. For more information, including how to exercise your rights, please see Adobe's Recruitment and Applicant Privacy Policy . For applicants in California, Adobe does not sell or share your personal information. I understand that the information I provide will be used in accordance with Adobe’s Recruitment and Applicant Privacy Policy (Please add the following link under Adobe’s Recruitment and Applicant Privacy Policy . I consent to the processing of my information, as described in that policy including that, in limited circumstances, Adobe may share information collected from me with trusted third parties who may be located outside my home country, to assist in certain phases of the hiring process (such as conducting background checks and for fraud prevention and detection purposes). Adobe may also use artificial intelligence tools to assist with aspects of administering the hiring process, but a human will always be making determinations as to any hiring decisions. I hereby certify that, to the best of my knowledge, the provided information (including attachments) is true and accurate. I acknowledge that providing false or misleading information may result in disqualification from the application process. By checking the box below, you acknowledge you have read these Terms & Conditions Check this box to confirm the statement above. *";
const adobe = (about = ADOBE) => box(POINTER, { ...T, about });
test("Adobe's real privacy box passes, and each unusual thing added to it does not", () => {
  ticks(true, [adobe(), { ...adobe(), step: 'Voluntary Disclosures' }]);
  ticks(false, [{ ...adobe(), section: 'Voluntary Self-Identification of Disability' }, box('I confirm it is true that I have a disability', { step: 'Voluntary Disclosures' })]);
  const add = ['I authorize Adobe to conduct a background check.', 'I consent to a background check.', 'By checking the box, you agree to a background investigation.', 'I consent to the processing of my information to run a credit check.', 'Any dispute goes to arbitration.', 'I waive my right to a trial.',
    'I will not compete with Adobe.', 'Adobe may use your information for marketing.', 'Adobe may send your information in text messages.', 'Adobe will add your information to its talent pool.', 'Adobe may use your information for future opportunities.', 'I agree to a medical exam.', 'I agree to a drug test.',
    'Checking this box is your electronic signature.', 'Adobe may sell your personal information.', 'Adobe may give your information to anyone.', 'Adobe may give your personal information to advertisers.', 'You must repay any costs.', 'Artificial intelligence tools will use your information to make hiring decisions.', 'I agree to be photographed.', 'You will move to California.', 'I consent to the processing of my information for hiring and to be filmed.',
    'I consent to the processing of my information for hiring and I agree to anything else.', 'Adobe may share your information with vendors for background checks.'];
  ticks(false, add.flatMap((x) => [adobe(`${x} ${ADOBE}`), adobe(ADOBE.replace('For applicants in', `${x} For applicants in`))]));
  ticks(false, [adobe(ADOBE.replace('conducting background checks', 'conducting drug tests')), adobe(ADOBE.replace('but a human will always be making determinations as to any hiring decisions', 'which decide who is hired'))]);
});
