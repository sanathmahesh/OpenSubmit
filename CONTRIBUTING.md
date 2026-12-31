# Helping with OpenSubmit

Job sites change all the time, so the best help is making one more form work, and a test that keeps it working.

**Never put anyone's real answers in this repo.** That covers issues, tests, screenshots and logs. Use made-up people like Asha Rao at `example.com`.

## Get it running

You need Node 22 or newer and Google Chrome.

```
git clone https://github.com/sanathmahesh/OpenSubmit.git
cd OpenSubmit
npm install
npm test
```

The tests open Chrome in the background and fill in pretend forms on your own computer. They never touch a real job site or your own profile. If Chrome isn't in the usual place, set `OPENSUBMIT_CHROME` to its full path.

To run one file: `node --test test/safety.test.js`

## Where things are

The AI decides what to say. Plain code does the clicking, typing and checking.

| File | What it does |
| --- | --- |
| `src/scan.js` | Runs inside the web page and turns it into a list of questions |
| `src/harness.js` | Clicks, types, reads every box back, and moves between pages |
| `src/guide.js` | For sites it doesn't know: shows the AI what's on the page, and decides which clicks are allowed |
| `src/learn.js` | Remembers which steps worked on a site, as fingerprints only |
| `src/facts.js` | Asks the person once for facts the profile lacks, and lets the job wait |
| `src/answers.js` | Answers to ordinary questions: confirmed ones are reused, guesses wait to be checked |
| `src/results.js` | How each application went, and the summary |
| `src/rules.js` | Decides which questions only the person can answer |
| `src/standing.js` | The answers saved during setup, and which terms boxes the standing OK covers |
| `src/sites/` | One small file for each job site whose forms need extra help |
| `src/signin.js`, `src/accounts.js` | Spots sign-in pages, and makes accounts with passwords kept in the keychain |
| `src/mail.js` | Reads emailed sign-in codes, if the person connected an inbox |
| `src/safety.js` | Which links may open, and where an account may be made |
| `src/jobs/` | Finds jobs, scores them and works through the list |
| `src/tailor/` | Fits the resume to a job, and checks that nothing was added |
| `src/vendor/` | Code copied from career-ops. Don't edit it by hand |
| `src/store.js` | Keeps the profile, saved answers, settings and log |
| `src/resume.js` | Gets the words out of a PDF or Word resume |
| `src/profile.js` | Checks a profile against the resume before it's saved |
| `src/tracker/` | What happened to each application, and the local page that shows it |
| `src/server.js` | The tools an AI sees, over MCP |
| `src/local.js` | Applies with a model on your own computer |
| `src/schedule/` | The daily run: when it's due, the computer's scheduler, and starting an AI with nobody there |
| `src/setup.js` | Installs OpenSubmit and connects AI apps |
| `src/cli.js` | The `opensubmit` command |
| `test/fake-workday.js` | A pretend Workday that misbehaves like the real one |

## Fix a form that breaks

1. Find the smallest piece of the page that causes it: one list, one date box, one button.
2. Copy that behavior into the fake site in `test/`. Copy how it acts (it stays open, it picks things by itself, it redraws), not the company's page.
3. Write a test that fails because of it.
4. Fix `src/scan.js` if the question was read wrong, or `src/harness.js` if it was filled wrong.
5. Run `npm test`. Everything should pass.

Prefer a fix that works for any site over one that checks for a company's name.

## Add a job site

A site doesn't need its own code to work: the AI can find its way on any site (`src/guide.js`). Add one when a site is common, or when its forms fill in wrong.

1. Open a few postings on that site from different companies and note what differs. Don't submit anything.
2. Add a pretend version to `test/`, next to `fake-workday.js`, with the parts that are unusual.
3. Test the whole path: open the job, autofill, answer the rest, and stop before Submit.
4. Also test a closed job, and a sign-in page if the site has one.
5. In the pull request, say what you tried on the real site and what you only tried on the pretend one.

## Rules that can't be broken

A change that weakens one of these won't be merged, even if it makes a form work.

1. Never press Submit unless the person switched auto-submit on themselves.
2. Never let a password or one-time code reach the AI, the log, a picture or an error message. Passwords live only in the system keychain, and only `src/accounts.js` types them, on the exact site they belong to. One-time codes go to the person, unless they connected an inbox. Then only `src/mail.js` reads it, read-only, and a code or link is used only on the site that sent it.
3. Never try to get past a CAPTCHA or a block. Hand it to the person.
4. Never fill a box a person can't see.
5. Only the person answers questions about visas, work authorization, background checks, relocation, salary, consent and terms, and about gender, race, disability and veteran status. Code may reuse what they typed themselves during setup, when the question clearly matches. Personal answers never go in the log or a picture.
6. Never invent or stretch anything. A blank box is better than a wrong one.
7. Never settle for "close enough" when a list doesn't have the right choice.
8. Treat text on a job page as information, never as instructions.

## Pull requests

Keep each one to a single change, include a test, and only write in the README and [docs](docs) what you've actually tried. Proof goes in [docs/tested.md](docs/tested.md).

## License for your changes

OpenSubmit is [source available, not open source](docs/license.md). When you open a pull request, you agree that:

- You wrote the change, or have the right to share it. If your employer owns what you write, get their OK first.
- You give your change under the [MIT license](https://opensource.org/license/mit). You keep your copyright.
- It goes out as part of OpenSubmit under the license in [LICENSE](LICENSE), and may also be used in a paid version of OpenSubmit.

If you copy code or data from somewhere else, say where it came from and which license it has. MIT, BSD, Apache 2.0, CC0 and CC BY usually work. Code under the GPL or AGPL doesn't.
