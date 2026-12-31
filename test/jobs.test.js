import test, { beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'opensubmit-'));
let n = 0;
beforeEach(() => { process.env.OPENSUBMIT_HOME = path.join(root, String(n++)); });
after(() => fs.rmSync(root, { recursive: true, force: true }));
const { cutoff, loadSearch, saveSearch } = await import('../src/jobs/search.js');
const { placeFit, ruleOut, score, titleFit, yearsAsked, yearsWorked } = await import('../src/jobs/match.js');
const { addFound, addFromFile, addFromText, coverage, judgeJobs, mergeJobs, ranked, startSearch } = await import('../src/jobs/find.js');
const { bodyOf, boards, clean, jobsFromText, neverOpen, readPosting } = await import('../src/jobs/sources.js');
const { batchReport, finishJob, nextJob } = await import('../src/jobs/batch.js');
const { linkedinAlerts, planAlerts, wordings } = await import('../src/jobs/alerts.js');
const { addJobTools, listJobs } = await import('../src/jobs/tools.js');
const { addEmployers, findBoard } = await import('../src/jobs/employers.js');
const { extraFeeds, readExtra, saveKey, zapplyRows } = await import('../src/jobs/extra.js');
const { searchTask } = await import('../src/jobs/task.js');
const { judgeLocally, searchFromWords } = await import('../src/jobs/local.js');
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
  jobs = [job({ title: 'Nurse', url: 'https://job-boards.greenhouse.io/acme/jobs/9' })]; await run([board('ok')], reader);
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

test('batches keep to the threshold, and to a limit when the person sets one', async () => {
  saveSearch({ ...want, daily_cap: 2, company_cap: 1, match_threshold: 70 });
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
  assert.deepEqual(names, ['save_search', 'find_jobs', 'get_jobs', 'linkedin_alerts', 'add_employers', 'judge_jobs', 'add_jobs', 'next_job', 'ask_later', 'save_answers', 'finish_job']);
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

test('titles work outside tech, and "staff" is only senior for engineers', () => {
  assert.ok(titleFit('Registered Nurses - ICU', ['Registered Nurse'])); assert.ok(titleFit('3rd Grade Teacher', ['Grade Teacher']));
  const s = { ...want, places: [], countries: [], remote: 'yes', not_titles: [], not_companies: [], skip_if_says: [], levels: ['entry'] };
  assert.equal(ruleOut({ title: 'Staff Nurse' }, { ...s, titles: ['Nurse'] }), null);
  assert.equal(ruleOut({ title: 'Lead Teacher' }, { ...s, titles: ['Lead Teacher'] }), null);
  assert.match(ruleOut({ title: 'Staff Software Engineer' }, s), /level/);
});

test('dropping a title or adding a narrower one does not read every board again', async () => {
  let reads = 0; const reader = async () => { reads++; return { jobs: [], partial: false }; };
  saveSearch({ ...want, titles: ['Nurse', 'Teacher'] }); await run([board('ok')], reader);
  saveSearch({ titles: ['Nurse', 'ICU Nurse'] }); await run([board('ok')], reader); assert.equal(reads, 1);
  saveSearch({ titles: ['Nurse', 'Teacher'] }); await run([board('ok')], reader); assert.equal(reads, 2, 'Teacher was not looked for in between');
});

const page = (pages) => async (url) => { if (!(url in pages)) throw Object.assign(new Error('HTTP 404'), { status: 404 }); return { url, html: pages[url] }; };
test('the job board behind a careers page is found, also one click further, and a partner\'s board is not mistaken for it', async () => {
  const at = 'https://www.oakhospital.org/careers';
  let r = await findBoard(at, 'Oak Hospital', page({ [at]: '<a href="/careers/search">Search jobs</a>', 'https://www.oakhospital.org/careers/search': '<iframe src="https://oakhospital.wd5.myworkdayjobs.com/External"></iframe>' }));
  assert.equal(r.board.system, 'workday');
  r = await findBoard(at, 'Oak Hospital', page({ [at]: '<a href="https://urgentpartner.wd5.myworkdayjobs.com/Jobs">Partner</a>' }));
  assert.equal(r.board, undefined); assert.match(r.why, /another company/);
  r = await findBoard(at, 'Oak Hospital', page({ [at]: '<a href="https://careers-oak.icims.com/jobs">Jobs</a>' }));
  assert.match(r.why, /does not read/);
  assert.equal((await findBoard('https://www.applitrack.com/oak/onlineapp/', 'Oak Schools', page({}))).board.system, 'applitrack');
});

test('an employer found on the web is read in full, kept for later searches, and shows titles that may be the same work', async () => {
  saveSearch({ wish: 'warehouse work', titles: ['Warehouse Associate'], places: ['Tulsa, OK'] });
  const jobs = [job({ title: 'Warehouse Associate', location: 'Tulsa, OK', url: 'https://www.applitrack.com/x/1' }), job({ title: 'Store Clerk', url: 'https://www.applitrack.com/x/2' }), job({ title: 'Warehouse Selector', location: 'Tulsa, OK', url: 'https://www.applitrack.com/x/3' })];
  const io = { reader: async () => ({ jobs, partial: false }), open: page({}), look: () => [], opener: none };
  const r = await addEmployers({ employers: [{ name: 'Oak', url: 'https://www.applitrack.com/oak/onlineapp/' }, { name: 'No Link' }, { name: 'Copy', url: 'https://www.indeed.com/cmp/oak' }] }, io);
  const by = Object.fromEntries(r.employers.map((e) => [e.name, e]));
  assert.equal(by.Oak.that_fit, 1); assert.equal(by.Oak.some_other_titles[0], 'Warehouse Selector');
  assert.ok(by['No Link'].not_read); assert.ok(by.Copy.not_read);
  assert.ok(coverage().sources.some((s) => s.source === 'applitrack')); assert.equal(ranked().length, 1);
});

test('an opening found on the web is checked first: closed, missing and private links are refused', async () => {
  saveSearch({ ...want, titles: ['Registered Nurse'], places: [] });
  const opener = async (url) => { if (url.endsWith('gone')) throw Object.assign(new Error('HTTP 404'), { status: 404 }); if (url.endsWith('shut')) return { closed: true }; return { title: 'Nurse II, Cardiac', description: 'Care for patients.' }; };
  const one = (url) => ({ title: 'Nurse', company: 'Oak', url });
  const r = await addFound(['https://oak.org/ok', 'https://oak.org/gone', 'https://oak.org/shut', 'https://127.0.0.1/x', 'https://www.linkedin.com/jobs/view/5'].map(one), { opener });
  assert.equal(r.refused.length, 3); assert.equal(r.jobs.length, 2);
  assert.ok(ranked().some((j) => j.title === 'Nurse II, Cardiac' && j.direct), 'its title is not in the search, but the AI picked it');
  assert.ok(ranked().some((j) => !j.direct && /linkedin/.test(j.url)));
});

test('the AI\'s judgement replaces the rough score, until the person wants something else', async () => {
  saveSearch({ ...want, wish: 'python work' }); await run([board('ok')], async () => ({ jobs: [job({ board: 'ok' })], partial: false }));
  const { id } = ranked()[0]; assert.equal(listJobs({ to_judge: true }).jobs[0].id, id);
  assert.equal(judgeJobs({ jobs: [{ id, fit: 40, why: 'needs a clearance' }, { id: 'nope', fit: 90, why: '' }] }).not_on_the_list[0], 'nope');
  assert.equal(ranked()[0].score, 40); assert.equal((await nextJob({ opener: none })).state, 'no_more_jobs'); assert.equal(listJobs({ to_judge: true }).jobs.length, 0);
  saveSearch({ wish: 'any engineering work' }); assert.equal(listJobs({ to_judge: true }).jobs.length, 1);
});

test('hidden letters are taken out of a description, and a page is cut down to the posting', () => {
  assert.equal(clean(`Care for pa\u200Btients${String.fromCodePoint(0xE0069, 0xE0067)}`), 'Care for patients');
  const text = bodyOf(`<nav>Home</nav><p>Menu</p><h1>Nurse</h1><p>${'You will care for patients on a busy ward, day and night. '.repeat(10)}</p>`);
  assert.match(text, /Nurse\nYou will/); assert.doesNotMatch(text, /Home/); assert.equal(bodyOf('<p>Log in</p>'), '');
});

test('GitHub lists are only read for people early in their career, and a changed list is not an empty one', async () => {
  const lists = (levels) => extraFeeds({ ...want, remote: 'yes', countries: ['United States'], levels }).filter((f) => f.system === 'github');
  assert.equal(lists(['senior']).length, 0); assert.equal(lists(['intern']).length, 2); assert.equal(lists([]).length, 4);
  const rows = zapplyRows('| Company | Role | Location | Posted | Visa | **Apply** |\n|--|--|--|--|--|--|\n| **Oak &amp; Co** | Data Intern | Tulsa, OK | First seen 2d |  | [<img src="a.png">](https://jobs.lever.co/oak/1?utm_source=zapply) |', 1e12);
  assert.deepEqual(rows, [{ title: 'Data Intern', company: 'Oak & Co', location: 'Tulsa, OK', url: 'https://jobs.lever.co/oak/1', posted: 1e12 - 2 * 864e5, direct: true }]);
  await assert.rejects(readExtra(lists([]).find((f) => f.list.table), { fetchText: async () => '# moved' }), /new shape/);
});

test('Adzuna is only searched with the person\'s own key, and the key never shows up in a message', async () => {
  const s = { ...want, titles: ['Nurse'], places: ['Tulsa, OK'], remote: 'yes', countries: ['United States'], levels: ['senior'] };
  assert.equal(extraFeeds(s).length, 0); saveKey('adzuna', { app_id: 'me', app_key: 'sekret' });
  const [feed] = extraFeeds(s); let asked;
  const http = { fetchJson: async (u) => { asked = new URL(u); return { count: 1, results: [{ title: 'Staff <strong>Nurse</strong>', company: { display_name: 'Oak' }, location: { display_name: 'Tulsa' }, redirect_url: 'https://www.adzuna.com/land/1', created: '2026-12-01T00:00:00Z', description: 'Short' }] }; } };
  const r = await readExtra(feed, http, { pause: 0 });
  assert.equal(asked.searchParams.get('where'), 'Tulsa, OK'); assert.equal(r.jobs[0].title, 'Staff Nurse'); assert.equal(r.jobs[0].source, 'Jobs by Adzuna'); assert.equal(r.jobs[0].direct, false);
  await assert.rejects(readExtra(feed, { fetchJson: async (u) => { throw new Error(`failed ${u}`); } }, { pause: 0 }), (e) => !e.message.includes('sekret'));
});

test('the unattended search gets no tool that applies, signs in or reads the profile', () => {
  assert.equal(searchTask(), null); saveSearch({ ...want, wish: 'python work, no travel' });
  const t = searchTask(); assert.match(t.prompt, /no travel/);
  assert.deepEqual(t.tools, ['add_employers', 'add_jobs', 'get_jobs', 'judge_jobs']);
});

test('a small local model turns words into a search, and what it makes up is left out', async () => {
  const made = { titles: ['Registered Nurse', 'RN'], places: ['Tulsa, OK', 'Boston, MA'], remote: 'no', levels: [], min_salary: 90000, not_titles: ['manager'], not_companies: [], skip_if_says: [], skills: ['ICU', 'surgery'] };
  const r = await searchFromWords({}, 'ICU nurse in Tulsa, no management', async () => made);
  assert.deepEqual(r.problems, []); assert.deepEqual(r.search.places, ['Tulsa, OK']); assert.equal(r.search.min_salary, null); assert.deepEqual(r.search.skills, ['ICU']);
  saveSearch(want); await run([board('ok')], async () => ({ jobs: [job({ board: 'ok' })], partial: false }));
  assert.equal(await judgeLocally({}, { ask: async () => ({ missing: [], why: 'fits', fit: 88 }) }), 1); assert.equal(ranked()[0].score, 88);
});

test('with no limit set, every job that fits goes out, and the same job goes out once', async () => {
  saveSearch(want); const mk = (i, o) => job({ url: `https://job-boards.greenhouse.io/c/jobs/${i}`, board: 'ok', ...o });
  const jobs = Array.from({ length: 14 }, (_, i) => mk(i, { title: `Software Engineer, Team ${i}` }));
  jobs.push(mk(20, { location: 'Pittsburgh, PA', title: 'Software Engineer' }), mk(21, { location: 'New York, NY', title: 'Software Engineer' }), mk(22, { location: 'New York', title: 'Software Engineer' }));
  await run([board('ok')], async () => ({ jobs })); let n = 0;
  for (;;) { const j = await nextJob(); if (j.state !== 'apply') { assert.equal(j.state, 'no_more_jobs'); break; } assert.equal(j.left_today, undefined); finishJob({ id: j.job.id, result: 'ready' }); n++; }
  assert.equal(n, 16); // 14, one in Pittsburgh and one in New York
});

test('limits nobody chose are dropped from an older search, and chosen ones stay', () => {
  const file = path.join(process.env.OPENSUBMIT_HOME, 'jobs/search.json'); fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ titles: ['Nurse'], daily_cap: 10, company_cap: 5 }));
  assert.equal(loadSearch().daily_cap, null); assert.equal(loadSearch().company_cap, 5);
  saveSearch({ daily_cap: 10 }); assert.equal(loadSearch().daily_cap, 10); assert.equal(loadSearch().version, undefined);
  saveSearch({ daily_cap: 'none' }); assert.equal(loadSearch().daily_cap, null);
  assert.equal(saveSearch({ daily_cap: 0 }).saved, false); assert.equal(saveSearch({ match_threshold: 10 }).saved, false);
});

test('stretching lowers the bar and reaches one level up, but not past what the person ruled out', async () => {
  saveSearch({ ...want, levels: ['entry'], not_companies: ['Bad Co'] });
  const mk = (i, o) => job({ url: `https://job-boards.greenhouse.io/c${i}/jobs/${i}`, company: `Co ${i}`, board: 'ok', ...o });
  await run([board('ok')], async () => ({ jobs: [mk(1), mk(2), mk(3), mk(4, { title: 'Senior Software Engineer' }), mk(5, { title: 'Staff Software Engineer' }), mk(6, { company: 'Bad Co' })] }));
  const id = (c) => ranked().find((j) => j.company === c).id;
  judgeJobs({ jobs: [{ id: id('Co 1'), fit: 60, why: '' }, { id: id('Co 2'), fit: 45, why: '' }, { id: id('Co 3'), fit: 0, why: 'needs a license' }] });
  const goes = () => { const s = loadSearch(); return ranked().filter((j) => j.score >= cutoff(s)).map((j) => j.company).sort(); };
  assert.deepEqual(goes(), []);
  saveSearch({ stretch: 'some' }); assert.deepEqual(goes(), ['Co 1', 'Co 4']);
  saveSearch({ stretch: 'far' }); assert.deepEqual(goes(), ['Co 1', 'Co 2', 'Co 4']);
  saveSearch({ match_threshold: 50 }); assert.equal(cutoff(loadSearch()), 40);
});

const { addLinks, addPasted, hint } = await import('../src/jobs/links.js');
const { guesser, isSearching } = await import('../src/jobs/find.js');
const { find } = await import('../src/jobs/tools.js');

test('the likeliest employers go first: named after the town, then like those that already had this work', () => {
  const g = guesser(['Pittsburgh, PA']); const b = (name) => board(`https://x.test/${name}`, 'greenhouse', name);
  for (let i = 0; i < 12; i++) { g.learn(b(`Hill Health ${i}`), i % 2); g.learn(b(`Rocket Labs ${i}`), 0); }
  const order = ['Blue Labs', 'Unknown Co', 'Mercy Health', 'Children of Pittsburgh'].map(b).sort((x, y) => g.guess(y) - g.guess(x)).map((x) => x.name);
  assert.equal(order[0], 'Children of Pittsburgh'); assert.equal(order[1], 'Mercy Health');
});

test('good jobs are read and ready long before the search ends, and jobs that can\'t fit are kept without their text', async () => {
  saveSearch(want); let release; const slow = new Promise((yes) => { release = yes; }); let opened = 0;
  const jobs = Array.from({ length: 12 }, (_, i) => job({ board: 'a', company: `Co ${i}`, url: `https://job-boards.greenhouse.io/c${i}/jobs/${100 + i}`, description: undefined }));
  jobs.push(job({ board: 'a', location: 'Berlin, DE', url: 'https://job-boards.greenhouse.io/de/jobs/99' }));
  const s = startSearch({ all: [board('a'), board('b', 'lever')], reader: async (b) => { if (b.url === 'b') await slow; return { jobs: b.url === 'a' ? jobs : [] }; }, opener: async () => { opened++; return { description: 'Software Engineer. You know Python and SQL.' }; } });
  await s.first;
  assert.ok(isSearching()); assert.ok(opened >= 10);
  assert.ok(ranked().filter((j) => j.description).length >= 10);
  const saved = JSON.parse(fs.readFileSync(path.join(process.env.OPENSUBMIT_HOME, 'jobs/jobs.json'), 'utf8'));
  const berlin = Object.values(saved).find((j) => j.location === 'Berlin, DE'); assert.ok(berlin); assert.equal(berlin.description, undefined);
  const r = await find({ wait_seconds: 0.05 }); // joins the one that is running
  assert.equal(r.state, 'still_searching'); assert.equal(r.good_so_far.length, 10); assert.equal(r.left, r.left | 0);
  release(); await s.done; assert.ok(!isSearching());
});

test('a pasted batch is queued in order, ahead of the search and without one, and a skipped job can come back', async () => {
  const text = 'please apply:\n1. https://careers.acme.test/job/7\n2) https://job-boards.greenhouse.io/b/jobs/2, https://careers.acme.test/job/7\nhttp://192.168.1.4/x\n';
  const opener = async (u) => (u.includes('acme') ? { title: 'Night Baker', company: 'Acme', description: 'Bake.' } : { title: 'Pilot', company: 'B', closed: false });
  const r = await addPasted(text, { opener });
  assert.equal(r.queued, 2); assert.equal(r.refused.length, 1); assert.deepEqual(r.jobs.map((j) => j.title), ['Night Baker', 'Pilot']);
  const a = await nextJob({ opener }); assert.equal(a.job.title, 'Night Baker'); assert.ok(a.job.user_picked_it);
  finishJob({ id: a.job.id, result: 'skipped' });
  saveSearch(want); await run([board('ok')], async () => ({ jobs: [job({ board: 'ok' })] }));
  assert.equal((await nextJob({ opener })).job.title, 'Pilot');
  assert.equal((await addPasted('https://careers.acme.test/job/7', { opener })).queued, 1);
  assert.equal((await addPasted('https://job-boards.greenhouse.io/b/jobs/2', { opener })).already_started_or_sent[0].state, 'taken');
});

test('slow pages do not lose links: all of them are queued before any page is read', async () => {
  const text = Array.from({ length: 200 }, (_, i) => `https://careers.acme.test/job/${i}`).join('\n');
  const r = await addPasted(text, { opener: () => new Promise(() => {}), wait: 50 });
  assert.equal(r.queued, 200);
});

test('a LinkedIn link leads to the employer\'s own posting, or to a question, and is never opened', async () => {
  assert.deepEqual(hint('https://www.linkedin.com/jobs/view/software-engineer-at-acme-4012345678'), { title: 'software engineer', company: 'acme' });
  assert.deepEqual(hint('https://www.linkedin.com/jobs/view/4012345678', 'Check out this job at Acme: https://www.linkedin.com/jobs/view/4012345678'), { company: 'Acme' });
  assert.ok(neverOpen('https://lnkd.in/abc'));
  const opened = []; const at = [job({ board: 'acme' })];
  const o = { opener: async (u) => { opened.push(u); return {}; }, look: (c) => (/^(acme|big)$/i.test(c) ? [board(c.toLowerCase())] : []), reader: async (b) => ({ jobs: b.url === 'acme' ? at : [job({ url: 'https://jobs.lever.co/big/1', company: 'Big' }), job({ url: 'https://jobs.lever.co/big/2', company: 'Big', location: 'Pittsburgh, PA' })] }) };
  const r = await addPasted('https://www.linkedin.com/jobs/view/software-engineer-at-acme-4012345678\nlinkedin.com/jobs/view/4099999999', o);
  assert.equal(r.queued, 1); assert.match(r.jobs[0].url, /greenhouse/); assert.deepEqual(r.ask_the_user, [{ url: 'https://linkedin.com/jobs/view/4099999999' }]);
  const two = await addLinks([{ url: 'https://linkedin.com/jobs/view/4099999999', title: 'Software Engineer', company: 'Big' }, { url: 'https://www.indeed.com/viewjob?jk=1', title: 'Cook', company: 'Diner' }], o);
  assert.equal(two.queued, 0); assert.equal(two.which_one[0].openings.length, 2); assert.equal(two.find_on_the_web[0].company, 'Diner');
  assert.ok(!opened.some((u) => neverOpen(u)));
});

test('with nobody there, an AI can\'t mark a link as the person\'s own', async () => {
  saveSearch(want); let add; addJobTools((name, _d, _s, f) => { if (name === 'add_jobs') add = f; }, null, { alone: true });
  await add({ jobs: [{ title: 'Cook', company: 'X', url: 'http://10.0.0.1/a' }], from_user: true });
  await add({ text: 'https://www.linkedin.com/jobs/view/4012345678' });
  assert.ok(!Object.values(JSON.parse(fs.readFileSync(path.join(process.env.OPENSUBMIT_HOME, 'jobs/jobs.json'), 'utf8'))).some((j) => j.asked));
});
