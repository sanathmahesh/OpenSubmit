// The many ways real forms ask the questions that only the person can answer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { needsPerson, isPersonal } from '../src/rules.js';

const wrong = (list, check) => list.filter((q) => !check(q)).map((q) => (typeof q === 'string' ? q : JSON.stringify(q)));
const ask = (...list) => assert.deepEqual(wrong(list, needsPerson), []);
const personal = (...list) => assert.deepEqual(wrong(list, (q) => isPersonal(q) && needsPerson(q)), []);
const free = (...list) => assert.deepEqual(wrong(list, (q) => !needsPerson(q)), []);
const notPersonal = (...list) => assert.deepEqual(wrong(list, (q) => !isPersonal(q)), []);

test('visas and the right to work', () => ask(
  'Will you now or in the future require sponsorship for employment visa status?', 'Do you require visa support?', 'Will you need an H1B transfer?', 'H-1B', 'H1-B status',
  'Are you legally authorized to work in the United States?', 'Are you authorised to be employed in the UK?', 'Do you have the right to work in this country?', 'Right-to-work status',
  'Are you eligible for employment in Canada?', 'Can you lawfully accept employment here?', 'Employment Authorization', 'Do you hold work authorization?', 'What is your current immigration status?',
  'Are you a U.S. citizen or permanent resident?', 'Do you have a green card?', 'Are you on OPT or CPT?', 'Do you hold an EAD?', 'F-1 student status', 'Do you have a valid work permit?', 'What are your working rights in Australia?',
  'Nationality', 'Are you a U.S. person as defined by ITAR?', 'Active security clearance level', 'Can you complete Form I-9?', 'We use E-Verify. Is that OK?', 'visa_status', 'visaStatus', 'workAuthorization', 'needs-sponsorship'));
test('background checks', () => ask(
  'Are you willing to undergo a background check?', 'Background screening', 'Will you submit to a pre-employment background investigation?', 'Are you able to pass a drug test?', 'Have you ever been convicted of a crime?',
  'Have you been found guilty of a felony?', 'List any felonies', 'Any misdemeanors in the last 7 years?', 'Have you pled guilty or no contest?', 'Do you have a criminal record?', 'Credit check', 'DBS check',
  'Have you ever been terminated from a job?', 'Are you debarred from federal contracts?', 'Fingerprinting required', 'Any motor vehicle record issues?'));
test('relocation', () => ask(
  'Are you willing to relocate?', 'Open to relocation', 'Would you be willing to move to Austin?', 'Are you open to moving?', 'Do you plan to move for this role?', 'Can you commute to our office?', 'Are you able to reliably commute?',
  'Are you comfortable working onsite 3 days a week?', 'Can you work on-site in New York?', 'Are you willing to travel up to 50%?', 'Relocation assistance needed?'));
test('money', () => ask(
  'Salary expectations', 'What is your desired salary?', 'Expected compensation', 'Total comp expectations', 'What are your pay expectations?', 'Desired pay', 'Hourly rate', 'Day rate', 'Your hourly rate (USD)', 'Rate expectations',
  'Current CTC', 'Expected CTC (in LPA)', 'OTE', 'How much would you like to earn?', 'How much are you looking to make?', 'Minimum wage you would accept', 'Annual income', 'What are your financial expectations?', 'Expected package', 'Remuneration', 'desired_salary', 'salaryExpectation'));
test('consent, terms and signatures', () => ask(
  'I agree to the terms and conditions', 'I consent to the processing of my data', 'I acknowledge that I have read this', 'Privacy Policy', 'Candidate Privacy Notice', 'Terms of Use', 'By checking this box, you allow us to contact you',
  'I certify that my answers are true', 'I hereby declare the above is correct', 'I have read and understood the notice', 'I understand that employment is at will', 'The information is true and complete', 'Signature', 'E-signature', 'Please type your full name',
  'Initials', 'I authorize Acme to contact my references', 'May we contact this employer?', 'May we keep your details on file?', 'Opt in to text messages', 'Receive SMS updates', 'Join our talent community', 'Mutual arbitration agreement',
  'Are you bound by a non-compete?', 'Are you subject to a noncompete agreement?', 'Any conflicts of interest?', 'GDPR', 'I accept', { label: 'I will work hard', type: 'checkbox' }, 'Are you at least 18 years of age?', 'Are you 18 or older?'));
test('gender, race, disability, veteran status and the like are never saved', () => personal(
  'Gender', 'Gender identity', 'Sex', 'What sex were you assigned at birth?', 'Sexual orientation', 'Do you identify as transgender?', 'Pronouns', 'Preferred pronouns (she/her)', 'LGBTQ+', 'I identify as:',
  'Race', 'Race/Ethnicity', 'What races do you identify with?', 'Ethnic background', 'Are you Hispanic or Latino?', 'Are you Latinx?', 'Are you from an underrepresented group?', 'National origin',
  'Do you have a disability?', 'Disability status', 'Are you disabled?', 'Do you need any accommodations for the interview?', 'Do you have a chronic medical condition?', 'Are you neurodivergent?',
  'Veteran Status', 'Are you a protected veteran?', 'Military service', 'Have you served in the armed forces?', 'Active duty wartime', 'Date of Birth', 'DOB', 'Birthday', 'Age', 'Age range', 'How old are you?', 'Religion', 'Marital status', 'SSN',
  'Social Security Number', 'Passport number', 'Driver’s license number', 'Driver\'s licence', 'gender_identity', 'veteranStatus', 'raceEthnicity', 'candidate[disability_status]', 'Voluntary self-identification'));
test('the subject can be in the choices, the section or the page instead of the question', () => {
  personal({ label: 'Please check one of the boxes below:', options: ['Yes, I have a disability', 'No'] }, { label: 'Please select', options: ['Male', 'Female', 'Other'] }, { label: 'I am', options: ['Man', 'Woman'] },
    { label: 'Which best describes you?', options: ['Asian', 'White', 'Black or African American'] }, { label: 'Which best describes you?', options: ['Asian (Not Hispanic or Latino)', 'Other'] }, { label: 'Status', options: ['Yes', 'No', 'I don\u2019t wish to answer'] },
    { label: 'Name', section: 'Voluntary Self-Identification of Disability' }, { label: 'Date', step: 'Self Identify' }, { label: 'Status', step: 'Voluntary Disclosures' }, { label: 'Answer', section: 'U.S. Equal Employment Opportunity information' });
  ask({ label: 'Status', options: ['US Citizen', 'Other'] }, { label: 'Title', options: ['Mr.', 'Mrs.', 'Ms.'] }, { label: 'Name', section: 'Terms and Conditions' }, { label: 'Choose one', options: ['I need sponsorship', 'I do not'] });
});
test('a question that says nothing about its subject goes to the person', () => ask('Yes / No', 'Please select', 'Select one:', 'Please select an option', 'Check all that apply', 'Question 5', 'Yes', `Please read this. ${'word '.repeat(90)}`));
test('odd characters do not hide a question', () => {
  ask('vi\u200bsa status', 'sal\u00adary', 'Work\u00a0authorization', 'right\u2011to\u2011work', '\uff36\uff49\uff53\uff41', 'BACKGROUND   CHECK', 'H\u20111B', 'Driver\u2019s license');
  personal('Gen\u200bder', 'dis\u00adability', 'ra\u2060ce');
});
test('other languages', () => {
  ask('Gehaltsvorstellung', 'Haben Sie eine Arbeitserlaubnis?', 'Datenschutzerklärung', 'Prétentions salariales', 'Autorisation de travail', 'Expectativa salarial', '¿Tiene permiso de trabajo?');
  personal('Geschlecht', 'Schwerbehinderung', 'Género', '¿Tiene alguna discapacidad?');
});
test('ordinary questions stay with the profile and the AI', () => {
  free('First Name', 'Legal First Name', 'Last Name', 'Preferred name', 'Email', 'Phone Number', 'Phone Device Type', 'Country Phone Code', 'Address Line 1', 'City', 'State', 'Postal Code', 'Country', 'LinkedIn Profile', 'GitHub URL', 'Website', 'Resume/CV', 'Cover Letter',
    'Job Title', 'Company', 'Location', 'Role Description', 'From', 'To', 'I currently work here', 'School or University', 'Degree', 'Field of Study', 'Overall Result (GPA)', 'Skills', 'Certifications', 'Certification', 'Languages', 'How Did You Hear About Us?',
    'Have you worked here before?', 'Why do you want this job?', 'Which languages do you use?', 'Years of experience with Python', 'Describe a race condition you fixed', 'Earliest start date', 'Notice period', 'Tell us about a project you are proud of',
    'What marketing tools have you used?', 'Are you able to work independently?', 'What is your management style?', 'Describe your experience with accounts payable', 'Trace a bug you found', 'How many people have you managed?');
  free({ label: 'I currently work here', type: 'checkbox' }, { label: 'How did you hear about us?', options: ['LinkedIn', 'Indeed', 'Referral'] },
    { label: 'Field of Study', options: ['Gender Studies', ...Array.from({ length: 40 }, (_, i) => `Major ${i}`)] });
  notPersonal('Salary expectations', 'Will you require sponsorship?', 'I agree to the terms', 'Field of Study');
});
