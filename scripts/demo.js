// The demo in the README: OpenSubmit filling in the practice form from test/fake-workday.js, stopping before Submit.
// Run it with: node scripts/demo.js
// The form, the person and the answers are made up. The answers an AI would write are scripted here; the filling is the real thing.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'opensubmit-demo-'));
process.env.OPENSUBMIT_HOME = home;
const { Harness } = await import('../src/harness.js');
const { saveProfile } = await import('../src/store.js');
const { start } = await import('../test/fake-workday.js');
const { findChrome } = await import('../src/setup.js');
process.env.OPENSUBMIT_CHROME ||= findChrome() || '';

saveProfile({
  first_name: 'Asha', last_name: 'Rao', email: 'asha.rao@example.com', phone: '4125550100', city: 'Pittsburgh', state: 'Pennsylvania',
  resume: path.resolve(import.meta.dirname, '../test/fixtures/resume.pdf'),
  work: [
    { title: 'Software Engineer Intern', company: 'Acme Robotics', location: 'Pittsburgh, PA', from: '05/2026', to: '08/2026', description: 'Built a scheduling service in Go that cut dispatch time by 30%' },
    { title: 'Backend Developer', company: 'Globex', location: 'Melbourne, Australia', from: '01/2024', to: '07/2025', description: 'Moved 40 reports from cron jobs to Airflow' },
  ],
  education: [{ school: 'Carnegie Mellon University', degree: 'Masters', field: 'Management Information Systems', from: '2025', to: '2026' }],
});

const css = `body{font:17px/1.4 system-ui,sans-serif!important;margin:0 auto!important;padding:64px 0 130px;max-width:720px;color:#1f2933;background:#f6f7f9}
main{background:#fff;border-radius:10px;padding:20px 32px;box-shadow:0 1px 4px #0002}h2{margin:14px 0 2px}h3{margin:18px 0 4px;font-size:18px}[data-automation-id=progressBarActiveStep]{color:#52606d;margin-bottom:12px}
label,legend{font-weight:600;font-size:15px}label b{color:#c22}fieldset label{font-weight:400}.f>input[type=text],.box,textarea,.f>button{box-sizing:border-box;width:100%;font:inherit;padding:8px 10px;border:1px solid #9aa5b1;border-radius:6px;background:#fff;text-align:left}
.box input{border:0;font:inherit;width:100%;outline:0}.box [role=option]{display:inline-block;background:#e3edf9;border-radius:5px;padding:2px 9px}textarea{height:64px}[role=spinbutton]{font:inherit;padding:7px;margin-right:6px;border:1px solid #9aa5b1;border-radius:6px;width:56px!important}
button{font:inherit;padding:9px 18px;border-radius:6px;border:1px solid #9aa5b1;background:#fff}.pop{width:100%!important;box-shadow:0 6px 18px #0003;border-color:#9aa5b1!important;border-radius:6px}.answer{color:#334;margin-bottom:4px;min-height:1em}
/* The fake review page doesn't list dates or anything left blank, so don't show empty rows. */
main>div:has(>.answer:empty){display:none}
.demo-now{outline:3px solid #2f7de1!important;outline-offset:5px;border-radius:6px}
#demo-top,#demo-bottom{position:fixed;left:0;right:0;z-index:99;pointer-events:none;text-align:center}
#demo-top{top:0;background:#ffe9a8;color:#4a3800;font-size:15px;padding:8px}#demo-bottom{bottom:0;background:#14213d;color:#fff;font-size:23px;font-weight:600;padding:20px 16px}`;
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });

const site = await start();
const h = new Harness();
await h.browser();
const cdp = await h.ctx.newCDPSession(h.page);
const { windowId } = await cdp.send('Browser.getWindowForTarget');
await cdp.send('Browser.setWindowBounds', { windowId, bounds: { left: 0, top: 0, width: 1280, height: 800 } }).catch(() => {});
await h.page.route('**/*', async (route) => {
  const r = await route.fetch();
  const body = (await r.text()).replaceAll('Adobe Source', 'Company Website').replaceAll('Adobe.com', 'Careers page').replaceAll('Adobe MAX', 'Company event')
    .replace('<div id=app>', `<style>${css}</style><div id=demo-top>Practice form with a made-up person. Not a real company or job.</div><div id=demo-bottom></div><div id=app>`);
  await route.fulfill({ response: r, body });
});
const caption = async (t, ms = 1500) => { await h.page.evaluate((x) => { document.getElementById('demo-bottom').textContent = x; }, t); await wait(ms); };

// Bring each box into view and outline it before the real code fills it.
const fillOne = h.fillOne.bind(h);
h.fillOne = async (f, v) => {
  await h.scan({ mark: f.id });
  await h.page.evaluate(() => {
    document.querySelectorAll('.demo-now').forEach((e) => e.classList.remove('demo-now'));
    const el = document.querySelector('[data-opensubmit]'); const box = el?.closest('.f, fieldset, [role=group]') || el;
    box?.classList.add('demo-now'); box?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  });
  await wait(260);
  const r = await fillOne(f, v);
  await wait(160);
  return r;
};
const check = (r) => { if (r.problems?.length || r.ask_user?.length) throw new Error(JSON.stringify(r)); };
const next = async (page) => { const v = await h.next(); if ((v.page || v.state) !== page && v.state !== page) throw new Error(`expected ${page}, got ${JSON.stringify(v)}`); };

try {
  let v = await h.open(`${site.url}/open/job/1`);
  if (v.page !== 'My Information') throw new Error(JSON.stringify(v));
  console.log('START');
  await caption('OpenSubmit fills in the application from your saved profile', 1800);
  check(await h.autofill());
  await caption('Your AI answers what is left', 700);
  check(await h.fill({ 'How Did You Hear About Us?': 'Job Board > LinkedIn', 'Have you worked here before?': 'No' }));
  await wait(500); await next('My Experience');
  await caption('Jobs, school and resume come from your profile too', 700);
  check(await h.autofill());
  await wait(500); await next('Application Questions');
  await caption('Your AI answers what is left', 700);
  const id = (re) => v.questions.find((q) => re.test(q.id)).id;
  v = await h.questions();
  check(await h.fill({ 'Which languages do you use?': ['Python'], [id(/Why do you/)]: 'I built a scheduling service that cut dispatch time by 30%, and I want to do more work like that.' }));
  await caption('Visa and personal questions always go to you', 1200);
  const yours = { [id(/sponsorship/)]: 'No', Gender: 'Decline to say', [id(/check one of the boxes/)]: 'I do not want to answer' };
  check(await h.fill(yours, { confirmed: Object.keys(yours) }));
  await wait(500); await next('review');
  await caption('It stops here. You check it and press Submit.', 1200);
  await h.page.evaluate(() => scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' }));
  await wait(3500);
  if (await h.page.evaluate(() => window.__submits) !== 0) throw new Error('Submit was pressed');
  console.log('END');
} finally {
  await h.close(); site.stop();
  fs.rmSync(home, { recursive: true, force: true, maxRetries: 5 });
}
