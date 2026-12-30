# OpenSubmit

**Bring your own AI. It applies to jobs for you.** Nobody should have to type their resume twice.

You give your AI a job link. OpenSubmit opens it in Chrome on your computer, fills in what it knows from your profile, lets your AI answer the rest, and re-reads every box. You press Submit.

> Early version. It passes its tests on a fake Workday form. It has not been tested on real job sites yet.

## Set up

You need Node 20 or newer, and Google Chrome.

```
npm install
node src/cli.js init
```

Fill in `~/.opensubmit/profile.json`, or ask your AI to do it from your resume.

Connect your AI (use the full path to this folder):

```
claude mcp add opensubmit -- node /full/path/to/opensubmit/src/cli.js mcp
codex mcp add opensubmit -- node /full/path/to/opensubmit/src/cli.js mcp
```

Then say: "Apply to this job: <link>"

## What it won't do

- Press Submit, unless you run `node src/cli.js auto-submit on`
- Type your password, or get past a CAPTCHA
- Answer visa, background check, salary, relocation or personal questions without asking you
- Pick something "close enough" from a list

## See what you sent

`node src/cli.js log` lists your applications and points out anything that looks off. Everything is in `~/.opensubmit` on your computer.

## Where things are

- `src/scan.js` reads the page and turns it into a list of questions
- `src/harness.js` clicks, types and double-checks
- `src/rules.js` decides which questions only you can answer
- `src/store.js` keeps your profile and the log
- `src/server.js` connects to your AI (MCP)
- `test/fake-workday.js` is the pretend site that misbehaves like the real one

Run the tests with `npm test`. If Chrome isn't in the usual place, set `OPENSUBMIT_CHROME` to its path.

## Help out

Found a form it can't handle? Copy what went wrong into `test/fake-workday.js`, make the test fail, then fix it. Never include anyone's real answers.

MIT license.
