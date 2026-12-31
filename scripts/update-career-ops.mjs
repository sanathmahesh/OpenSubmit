#!/usr/bin/env node
// Copies the parts of career-ops that read public job boards, its list of employers, and two page designs into src/vendor/career-ops.
// Use: node scripts/update-career-ops.mjs <folder with a clone of career-ops>
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';

const from = path.resolve(process.argv[2] || '.');
const to = path.resolve(import.meta.dirname, '../src/vendor/career-ops');
if (!fs.existsSync(path.join(from, 'employers/boards'))) { console.error('That folder is not a clone of career-ops.'); process.exit(1); }

// Left out: career-ops itself leaves these out of its picks, Rippling because its terms do not allow automated reading.
const SKIP = new Set(['rippling', 'bamboohr', 'icims', 'ukg', 'ultipro']);
// Sites that list jobs from many employers, or one very large employer, through an open feed.
const FEEDS = ['remoteok', 'remotive', 'weworkremotely', 'himalayas', 'hackernews', 'arbeitnow', 'jobicy', 'workingnomads', 'jobspresso', 'nodesk', '4dayweek', 'pythonorg', 'a16z-speedrun-talent', 'startup-jobs', 'cryptocurrencyjobs', 'larajobs', 'amazon', 'tiktok', 'goldman', 'epam', 'ibm', 'atlassian'];
// Job systems that are not in the employer list, but that a school, hospital, shop or truck company found on the web may use.
const MORE = ['neogov', 'schoolspring', 'applitrack', 'redrover', 'tenstreet', 'harri', 'careerplug', 'higherme', 'hireclick', 'applicantstack', 'workstream', 'jobvite', 'taleobe', 'adp-workforcenow', 'radancy', 'hirehive', 'careerpuck', 'dover', 'gem', 'polymer', 'successfactors-classic'];

const rows = []; const systems = new Set();
for (const ats of fs.readdirSync(path.join(from, 'employers/boards')).sort()) {
  if (SKIP.has(ats) || !fs.existsSync(path.join(from, `providers/${ats}.mjs`))) continue;
  for (const f of fs.readdirSync(path.join(from, 'employers/boards', ats)).sort()) {
    for (const line of fs.readFileSync(path.join(from, 'employers/boards', ats, f), 'utf8').split('\n')) {
      if (!line.trim()) continue;
      const r = JSON.parse(line);
      if (r.retired) continue;
      systems.add(ats); rows.push([ats, r.careers_url, r.name.replace(/[\t\n]/g, ' ')].join('\t'));
    }
  }
}

fs.rmSync(to, { recursive: true, force: true });
const seen = new Set(); const todo = [...systems, ...FEEDS, ...MORE].map((n) => `providers/${n}.mjs`).concat('lib/linkedin-import.mjs', 'liveness-core.mjs', 'posting-guard.mjs', 'web/src/lib/cli-launch.mjs'); // reads alert emails, tells a closed posting from an open one, takes hidden text out of a posting, starts an AI program on Windows
while (todo.length) {
  const f = path.normalize(todo.pop());
  if (seen.has(f)) continue;
  seen.add(f);
  let code = fs.readFileSync(path.join(from, f), 'utf8');
  for (const [, spec] of code.matchAll(/(?:from|import)\s*\(?\s*'(\.[^']+)'/g)) todo.push(path.join(path.dirname(f), spec));
  // OpenSubmit says who it is. It does not pose as a browser to get past a block, in its name or in its connection.
  if (f === 'user-agent.mjs') code = `// Changed by OpenSubmit: one honest name everywhere, never a browser's.\nexport const DEFAULT_USER_AGENT = process.env.OPENSUBMIT_USER_AGENT || 'Mozilla/5.0 (compatible; OpenSubmit/0.1)';\nexport const BROWSER_LIKE_USER_AGENT = DEFAULT_USER_AGENT;\nexport const MACOS_BROWSER_LIKE_USER_AGENT = DEFAULT_USER_AGENT;\n`;
  if (f === 'providers/_tls-connect.mjs') {
    const next = code.replace(/const BROWSER_LIKE_TLS_HOST_RES = \[[\s\S]*?\n\];/, '// Changed by OpenSubmit: no site gets a connection dressed up as a browser.\nconst BROWSER_LIKE_TLS_HOST_RES = [];');
    if (next === code) throw new Error('_tls-connect.mjs has changed. Check it by hand.');
    code = next;
  }
  fs.mkdirSync(path.dirname(path.join(to, f)), { recursive: true });
  fs.writeFileSync(path.join(to, f), code);
}
// Any other place that writes a browser's name by hand would slip past the change above.
const posing = [...seen].filter((f) => /Mozilla\/5\.0 \((Windows|Macintosh|X11)/.test(fs.readFileSync(path.join(to, f), 'utf8')));
if (posing.length) throw new Error(`These still pose as a browser: ${posing.join(', ')}`);

// The look of the resume and the cover letter. src/tailor/pdf.js uses the styles and writes its own page.
for (const f of ['templates/cv-template.jake.html', 'templates/cover-letter-template.html']) {
  fs.mkdirSync(path.join(to, 'templates'), { recursive: true });
  fs.copyFileSync(path.join(from, f), path.join(to, f));
}
fs.writeFileSync(path.join(to, 'boards.tsv.gz'), zlib.gzipSync(rows.join('\n'), { level: 9 }));
fs.copyFileSync(path.join(from, 'tracker-aliases.json'), path.join(to, 'tracker-aliases.json')); // liveness-core.mjs reads it when it loads
fs.copyFileSync(path.join(from, 'LICENSE'), path.join(to, 'LICENSE'));
fs.copyFileSync(path.join(from, 'employers/LICENSE'), path.join(to, 'BOARDS-LICENSE'));
fs.copyFileSync(path.join(from, 'employers/THIRD_PARTY_NOTICES.md'), path.join(to, 'BOARDS-THIRD-PARTY-NOTICES.md'));
// The names of the application statuses, turned from YAML into JSON so nothing extra has to be installed to read them.
const states = fs.readFileSync(path.join(from, 'templates/states.yml'), 'utf8').split(/^ {2}- id: /m).slice(1).map((b) => ({
  id: b.split('\n')[0].trim(), label: /^ {4}label: (.+)$/m.exec(b)[1].trim(),
  aliases: /^ {4}aliases: \[(.*)\]$/m.exec(b)[1].split(',').map((s) => s.trim().replace(/^"|"$/g, '')).filter(Boolean),
}));
if (!states.some((s) => s.id === 'applied')) throw new Error('templates/states.yml has changed. Check it by hand.');
fs.mkdirSync(path.join(to, 'templates'), { recursive: true });
fs.writeFileSync(path.join(to, 'templates/states.json'), `${JSON.stringify(states, null, 1)}\n`);
const commit = execFileSync('git', ['-C', from, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
fs.writeFileSync(path.join(to, 'README.md'), `# From career-ops

Copied from https://github.com/career-ops-hq/career-ops at commit \`${commit}\` by \`scripts/update-career-ops.mjs\`. Don't edit by hand.

- The code is under the MIT license in \`LICENSE\`, not the license of the rest of OpenSubmit.
- \`boards.tsv.gz\` is the Employer registry by the career-ops contributors, CC BY 4.0, https://github.com/career-ops-hq/career-ops. See \`BOARDS-LICENSE\` and \`BOARDS-THIRD-PARTY-NOTICES.md\`.

\`posting-guard.mjs\` is career-ops' port of \`posting_guard.py\` from https://github.com/MadsLorentzen/ai-job-search, also MIT. The search steps in \`src/jobs/task.js\` are adapted from career-ops' \`modes/titles.md\`, \`modes/scan.md\` and \`modes/_shared.md\`.

Changes: only the readers and page designs OpenSubmit uses are here, and cli-launch.mjs, which starts an AI program safely on Windows. The employer list keeps the job system, address and name of each board, without retired boards or boards on ${[...SKIP].join(', ')}. Every request says it comes from OpenSubmit; the parts that made requests look like a browser are switched off. The application statuses in \`templates/states.json\` are \`templates/states.yml\`, kept as JSON. The hosted career-ops job map is not used.
`);
console.log(`${rows.length} boards on ${systems.size} job systems, ${FEEDS.length} feeds, ${seen.size} files, ${Math.round(fs.statSync(path.join(to, 'boards.tsv.gz')).size / 1024)} KB of boards`);
