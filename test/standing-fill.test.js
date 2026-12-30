// Saved answers to sensitive questions are used by code, never shown to the AI, and never stretched.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { start } from './fake-workday.js';

process.env.OPENSUBMIT_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'opensubmit-standing-'));
process.env.OPENSUBMIT_HEADLESS = '1';
const { Harness } = await import('../src/harness.js');
const { saveStanding, standingAnswer } = await import('../src/standing.js');
const store = await import('../src/store.js');

test('a run fills saved answers and stops only for what they do not cover', async () => {
  const site = await start(); const h = new Harness();
  store.saveProfile({ first_name: 'Asha', last_name: 'Rao' });
  saveStanding({ country: 'United States', sponsorship: 'No', gender: 'Woman', veteran: 'I am not a veteran' });
  try {
    await h.open(`${site.url}/open/job/1`); await h.page.evaluate(() => show(2));
    const visa = (await h.questions()).questions.find((q) => /sponsorship/.test(q.id)).id;
    assert.equal(standingAnswer({ label: visa, type: 'dropdown' }), 'No');
    const r = await h.autofill();
    assert.ok(r.filled.includes(visa)); assert.ok(r.filled.includes('Gender')); assert.deepEqual(r.problems, []);
    assert.doesNotMatch(JSON.stringify(r) + JSON.stringify(await h.questions()), /"value":"Woman"/);
    const page = await h.scan();
    assert.equal(page.fields.find((f) => f.id === 'Gender').value, 'Woman');
    const disability = page.fields.find((f) => /boxes below/.test(f.id));
    assert.equal(disability.value, ''); // never answered during setup, so it waits for the person
    h.keep(page);
    assert.equal(h.log.rec.pages[page.step].find((x) => x.question === visa).answered_by, 'you, saved during setup');
    assert.doesNotMatch(JSON.stringify(h.log.rec), /Woman/);
    // "Decline to say" is not what they chose, so another site's list without a match goes to the person
    await h.page.evaluate(() => { show(2); document.querySelector('main').append(drop('What is your gender?', 0, ['Agender', 'Other'])); });
    const r2 = await h.autofill();
    assert.ok(r2.ask_user.includes('What is your gender?'));
  } finally { await h.close(); site.stop(); fs.rmSync(process.env.OPENSUBMIT_HOME, { recursive: true, force: true }); }
});

test('ordinary terms are ticked from the one standing OK, and their words are logged', async () => {
  process.env.OPENSUBMIT_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'opensubmit-terms-'));
  const site = await start(); const h = new Harness();
  store.saveProfile({ first_name: 'Asha', last_name: 'Rao' });
  const box = (words) => h.page.evaluate((t) => document.querySelector('main').replaceChildren(group('Terms and Conditions', [el(`<p>${t}</p>`), el('<div data-automation-id="formField-t"><label for=tt>Check this box to confirm the statement above.<b>*</b></label><input type=checkbox id=tt></div>')])), words);
  const id = 'Terms and Conditions / Check this box to confirm the statement above.';
  try {
    await h.open(`${site.url}/open/job/1`);
    await box('I certify that my answers are true and complete.');
    assert.ok((await h.autofill()).still_needed.includes(id)); // no standing OK yet
    assert.match((await h.questions()).questions[0].about, /answers are true/);
    saveStanding({ terms: 'Yes' });
    assert.deepEqual((await h.autofill()).filled, [id]);
    assert.match(h.log.rec.events.find((e) => e.what === 'agreed to').detail, /my answers are true and complete/);
    await box('I certify that my answers are true, and I agree to binding arbitration.');
    assert.ok((await h.autofill()).still_needed.includes(id));
  } finally { await h.close(); site.stop(); fs.rmSync(process.env.OPENSUBMIT_HOME, { recursive: true, force: true }); }
});
