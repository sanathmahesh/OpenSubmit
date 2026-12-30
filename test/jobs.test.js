import test, { beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'opensubmit-'));
let n = 0;
beforeEach(() => { process.env.OPENSUBMIT_HOME = path.join(root, String(n++)); });
after(() => fs.rmSync(root, { recursive: true, force: true }));
const { saveSearch } = await import('../src/jobs/search.js');
const { placeFit, ruleOut, score, titleFit, yearsAsked, yearsWorked } = await import('../src/jobs/match.js');
const { addFromFile, addFromText, coverage, mergeJobs, ranked, startSearch } = await import('../src/jobs/find.js');
const { boards, jobsFromText, neverOpen, readPosting } = await import('../src/jobs/sources.js');
const { batchReport, finishJob, nextJob } = await import('../src/jobs/batch.js');
const { linkedinAlerts, planAlerts, wordings } = await import('../src/jobs/alerts.js');
const { addJobTools } = await import('../src/jobs/tools.js');
const { AppLog, saveConfig } = await import('../src/store.js');

const want = { titles: ['Software Engineer'], places: ['Pittsburgh, PA', 'New York'], skills: ['Python', 'SQL'], years: 2 };
const NOW = Date.now();
const job = (o) => ({ title: 'Software Engineer', company: 'Acme', location: 'New York, NY', source: 'greenhouse', board: 'b1', direct: true, posted: NOW - 864e5, description: 'You know Python and SQL.', url: 'https://job-boards.greenhouse.io/acme/jobs/1', ...o });
const board = (url, system = 'greenhouse', name = 'Acme') => ({ url, system, name });
const none = async () => ({});
const run = (all, reader) => startSearch({ all, reader, opener: none }).done;

test('titles: other words for the same job match, other jobs do not', () => {
  for (const t of ['Senior Software Developer', 'Software Engineer II', 'Engineer, Software']) assert.ok(titleFit(t, want.titles), t);
  for (const t of ['Software Engineering Manager', 'Hardware Engineer', 'Technical Recruiter, Software Engineer']) assert.equal(titleFit(t, want.titles), 0, t);
});

test('places: abroad is out, and a job that does not say is kept and marked', () => {
  const s = { places: want.places, remote: 'yes', countries: ['United States'] };
  const fit = (location, more = {}) => placeFit({ title: 'x', location }, { ...s, ...more });
  for (const l of ['NYC', 'New York City, NY; San Francisco, CA', 'Remote, US', 'Pittsburgh', 'Remote - Global']) assert.equal(fit(l), 'yes', l);
  for (const l of ['London, UK', 'Remote - Germany', 'Remote (EMEA)', 'Remote - MX', 'Atlanta, GA', 'Berlin, DE']) assert.equal(fit(l), 'no', l);
  for (const l of ['', 'Remote', '3 Locations', 'United States', 'N/A']) assert.equal(fit(l), 'unsure', l);
  assert.equal(fit('Berlin, DE', { places: [] }), 'no');
  assert.equal(fit('New York', { remote: 'only' }), 'no');
});

test('experience is read from the page and from the profile, and lowers the score', () => {
  assert.equal(yearsAsked('5+ years of experience. 2-4 years of Java experience.'), 5);
  assert.equal(yearsAsked('We are 20 years old.'), null);
  assert.equal(yearsWorked({ work: [{ from: '01/2024', to: '12/2024' }, { from: '06/2024', to: '12/2024' }] }), 1);
  const s = saveSearch(want).search;
  assert.ok(score(job({}), s).score > score(job({ description: 'Python and SQL. 6+ years of experience.' }), s).score + 20);
  assert.equal(ruleOut(job({ description: 'Needs an active clearance.' }), { ...s, skip_if_says: ['active clearance'] }), 'it says "active clearance"');
});

test('a bad search setting is refused, not guessed at', () => {
  assert.equal(saveSearch({ titles: [] }).saved, false);
  assert.match(saveSearch({ ...want, salary: 5 }).problems[0], /not a search setting/);
  assert.match(saveSearch({ ...want, levels: ['boss'] }).problems[0], /not a level/);
});

test('the same job from two places is one entry with the employer\'s own link, in either order', () => {
  const agg = job({ url: 'https://remoteok.com/l/9', source: 'Remote OK', board: 'feed:remoteok', direct: false, company: 'Acme, Inc.', location: 'New York' });
  for (const order of [[agg, job({})], [job({}), agg]]) {
    const list = {}; assert.equal(mergeJobs(list, order), 1);
    const [j] = Object.values(list);
    assert.match(j.url, /greenhouse/); assert.ok(j.direct); assert.deepEqual(j.sources.sort(), ['Remote OK', 'greenhouse']);
  }
  const two = {}; mergeJobs(two, [job({}), job({ url: 'https://job-boards.greenhouse.io/acme/jobs/2' })]);
  assert.equal(Object.keys(two).length, 2);
});

test('a search reports every board: read, failed, gone, partly read and not covered', async () => {
  saveSearch(want);
  const all = [board('ok'), board('bad'), board('404'), board('part')];
  const part = [job({ url: 'https://job-boards.greenhouse.io/x/jobs/3', company: 'Part' })]; part.partial = true;
  const c = await run(all, async (b) => {
    if (b.url === 'bad') throw new Error('socket closed');
    if (b.url === '404') throw Object.assign(new Error('HTTP 404'), { status: 404 });
    return { jobs: b.url === 'part' ? part : [job({ board: 'ok' }), job({ board: 'ok', title: 'Chef', url: 'https://x.test/chef' })], partial: b.url === 'part' };
  });
  assert.deepEqual([c.checked, c.failed, c.closed_boards, c.left], [2, 1, 1, 0]);
  assert.equal(c.sources[0].why, 'could not connect (1)'); assert.equal(c.sources[0].partly_read, 1);
  assert.ok(c.not_covered.some((g) => g.source === 'LinkedIn'));
  assert.equal(ranked().length, 2); // the chef is not on the list
});

test('a second search skips boards read today, new titles start over, and a job that left its board is closed', async () => {
  saveSearch(want); let reads = 0; let jobs = [job({ board: 'ok' })];
  const reader = async () => { reads++; return { jobs, partial: false }; };
  await run([board('ok')], reader); await run([board('ok')], reader);
  assert.equal(reads, 1);
  saveSearch({ titles: ['Software Engineer', 'Data Analyst'] });
  assert.equal(coverage([board('ok')]).left, 1);
  jobs = []; await run([board('ok')], reader);
  assert.equal(reads, 2); assert.equal(ranked().length, 0);
});

test('a site that keeps refusing is left alone, and that is reported', async () => {
  saveSearch(want); let reads = 0;
  const all = Array.from({ length: 60 }, (_, i) => board(`b${i}`));
  const c = await run(all, async () => { reads++; throw Object.assign(new Error('HTTP 429'), { status: 429 }); });
  assert.ok(reads < 20); assert.match(c.sources[0].stopped, /refusing/); assert.ok(c.left > 40);
});

const ALERT = `Your job alert for Software Engineer in New York

Software Engineer
Acme
New York, NY
View job: https://www.linkedin.com/comm/jobs/view/4012345678/?trackingId=abc

Data Wizard
Hidden Co
New York, NY
View job: https://www.linkedin.com/comm/jobs/view/4099999999/?trackingId=def
`;
test('a LinkedIn alert is read without opening LinkedIn, and swaps in the employer\'s own link', async () => {
  saveSearch(want); const opened = [];
  assert.equal(jobsFromText(ALERT).length, 2);
  assert.ok(neverOpen('https://www.linkedin.com/jobs/view/1')); assert.equal(await readPosting('https://www.linkedin.com/jobs/view/1'), null);
  const r = await addFromText(ALERT, { look: (c) => (c === 'Acme' ? [board('acme')] : []), reader: async () => ({ jobs: [job({ board: 'acme' })] }), opener: async (u) => { opened.push(u); return {}; } });
  assert.deepEqual(opened, []);
  assert.match(r.jobs[0].url, /greenhouse/); assert.equal(r.jobs[0].open_yourself, undefined);
  assert.match(r.jobs[1].url, /linkedin/); assert.ok(r.jobs[1].open_yourself); assert.equal(r.jobs[1].does_not_fit, 'title');
  assert.deepEqual((await nextJob()).job.found_on.sort(), ['LinkedIn alert', 'greenhouse']);
  finishJob({ id: (await nextJob()).job.id, result: 'skipped' });
  assert.equal((await nextJob()).state, 'no_more_jobs'); // the LinkedIn-only one is never handed out
});

test('batches keep to the threshold, the daily cap and one title per company', async () => {
  saveSearch({ ...want, daily_cap: 2, match_threshold: 70 });
  const mk = (i, o) => job({ url: `https://job-boards.greenhouse.io/c${i}/jobs/${i}`, company: `Co ${i}`, board: 'ok', ...o });
  await run([board('ok')], async () => ({ jobs: [mk(1), mk(2, { posted: NOW - 9 * 864e5 }), mk(3, { posted: NOW - 20 * 864e5 }), mk(4, { company: 'Co 1', location: 'Pittsburgh, PA' }), mk(5, { description: 'Knitting. 12+ years of experience.' })] }));
  const a = await nextJob(); assert.equal(a.state, 'apply'); assert.equal(a.left_today, 1); assert.equal(a.auto_submit, false);
  assert.equal((await nextJob()).state, 'unfinished');
  assert.equal(finishJob({ id: a.job.id, result: 'submitted' }).saved, false); // the AI's word is not enough
  const log = new AppLog(a.job.url, a.job.title); log.status('submitted');
  assert.equal(finishJob({ id: a.job.id, result: 'ready' }).state, 'submitted'); // the log wins
  const b = await nextJob(); assert.notEqual(b.job.company, a.job.company);
  finishJob({ id: b.job.id, result: 'skipped', note: 'no' }); // costs nothing
  const c = await nextJob(); assert.equal(c.state, 'apply'); assert.equal(c.job.company, 'Co 3');
  finishJob({ id: c.job.id, result: 'needs_user', note: 'visa question' });
  assert.equal((await nextJob()).state, 'done_for_today');
  assert.equal(batchReport().jobs.find((j) => j.state === 'needs_user').note, 'visa question');
});

test('the page is read before a job is handed out, and it can lose its place', async () => {
  saveSearch({ ...want, skip_if_says: ['unpaid'] });
  await run([board('ok')], async () => ({ jobs: [job({ board: 'ok', description: undefined }), job({ board: 'ok', url: 'https://job-boards.greenhouse.io/b/jobs/2', company: 'B', posted: NOW - 9 * 864e5 })] }));
  fs.writeFileSync(path.join(process.env.OPENSUBMIT_HOME, 'jobs/jobs.json'), fs.readFileSync(path.join(process.env.OPENSUBMIT_HOME, 'jobs/jobs.json'), 'utf8').replace(/"read_at":\d+,?/g, '').replace(/,}/g, '}'));
  const r = await nextJob({ opener: async () => ({ description: 'This is unpaid.' }) });
  assert.equal(r.job.company, 'B');
});

test('nothing here can submit or switch auto-submit on', async () => {
  saveConfig({ auto_submit: false }); const names = [];
  addJobTools((name) => names.push(name));
  assert.deepEqual(names, ['save_search', 'find_jobs', 'get_jobs', 'linkedin_alerts', 'add_jobs', 'next_job', 'ask_later', 'save_answers', 'finish_job']);
  const code = fs.readdirSync(new URL('../src/jobs', import.meta.url)).map((f) => fs.readFileSync(new URL(`../src/jobs/${f}`, import.meta.url), 'utf8')).join('\n');
  assert.doesNotMatch(code, /saveConfig|\.submit\(/);
});

test('the employer list loads, and every request says it is OpenSubmit', async () => {
  assert.ok(boards().length > 60000);
  assert.ok(!boards().some((b) => /rippling|bamboohr|icims/.test(b.system)));
  const ua = await import('../src/vendor/career-ops/user-agent.mjs'); const tls = await import('../src/vendor/career-ops/providers/_tls-connect.mjs');
  for (const v of Object.values(ua)) assert.match(v, /OpenSubmit/);
  assert.equal(tls.isBrowserLikeTlsHost('adobe.wd5.myworkdayjobs.com'), false);
});

test('being offline does not use up the day: the search stops early and those boards are tried again', async () => {
  saveSearch(want); let reads = 0;
  const c = await run(Array.from({ length: 60 }, (_, i) => board(`b${i}`)), async () => { reads++; throw new TypeError('fetch failed'); });
  assert.ok(reads < 20); assert.match(c.sources[0].why, /could not connect/); assert.match(c.sources[0].stopped, /could not be reached/);
});

test('LinkedIn alerts: own titles first, then wordings the ranking accepts too', () => {
  assert.deepEqual(wordings('Software Engineer'), ['software developer']);
  assert.deepEqual(wordings('Civil Engineer'), []); // nobody advertises for a civil developer
  const { alerts, left_out } = planAlerts(saveSearch(want).search);
  assert.deepEqual(alerts.map((a) => `${a.keywords}/${a.place}/${a.remote}`), ['Software Engineer/Pittsburgh, PA/false', 'Software Engineer/New York/false', 'Software Engineer/United States/true', 'software developer/Pittsburgh, PA/false', 'software developer/New York/false', 'software developer/United States/true']);
  assert.deepEqual(left_out, []);
  for (const a of alerts) assert.ok(titleFit(a.keywords, want.titles));
  assert.deepEqual(planAlerts(saveSearch({ remote: 'only' }).search).alerts.map((a) => a.remote), [true, true]);
  assert.deepEqual(planAlerts(saveSearch({ remote: 'no', places: [] }).search).alerts.map((a) => a.place), ['United States', 'United States']);
});

test('LinkedIn alerts: stays under the limit, says what was left out, and remembers what is on', () => {
  saveSearch({ ...want, titles: ['Software Engineer', 'Data Analyst', 'Data Engineer', 'Product Manager'] });
  let r = linkedinAlerts();
  assert.equal(r.alerts.length, 10); assert.ok(r.left_out.includes('Product Manager, New York'));
  const u = new URL(r.alerts[2].link); assert.equal(u.searchParams.get('keywords'), 'Software Engineer'); assert.equal(u.searchParams.get('f_WT'), '2');
  r = linkedinAlerts({ turned_on: [1, 4] });
  assert.deepEqual(r.alerts.filter((a) => a.on).map((a) => a.n), [1, 4]);
  assert.match(coverage([]).not_covered.find((g) => g.source === 'LinkedIn').why, /2 of 10 suggested alerts are on/);
  assert.throws(() => linkedinAlerts({ turned_on: [40] }), /no alert number 40/);
  saveSearch({ titles: ['Software Engineer'] });
  assert.deepEqual(linkedinAlerts().no_longer_needed, ['Data Analyst, Pittsburgh, PA']);
  assert.equal(linkedinAlerts({ turned_off: [1] }).alerts[0].on, false);
});

test('an alert email that lost its links still finds the jobs on the employer\'s own board', async () => {
  saveSearch(want);
  const copied = 'Your job alert for Software Engineer\n\nSoftware Engineer\nAcme · New York, NY (Hybrid)\n3 school alumni\n\nSoftware Engineer\nHidden Co · New York, NY (On-site)\nEasy Apply\n\nLinkedIn Ireland · Dublin';
  const r = await addFromText(copied, { look: (c) => (c === 'Acme' ? [board('acme')] : []), reader: async () => ({ jobs: [job({ board: 'acme' })] }), opener: none });
  assert.equal(r.added, 1); assert.match(r.jobs[0].url, /greenhouse/);
  assert.deepEqual(r.no_link, ['Software Engineer, Hidden Co (New York, NY)']);
  assert.equal(r.jobs[0].does_not_fit, undefined);
});

test('a saved alert file is read, and other files are not', async () => {
  saveSearch({ titles: ['Data Wizard'] });
  const file = path.join(root, 'alert.eml'); fs.writeFileSync(file, ALERT.replace('Acme', 'Nowhere Ltd Zq').replace('Hidden Co', 'Nowhere Too Zq'));
  assert.equal((await addFromFile(file)).added, 2);
  await assert.rejects(addFromFile('/etc/passwd'), /Save the email/);
});
