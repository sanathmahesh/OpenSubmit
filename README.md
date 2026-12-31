# OpenSubmit

**Bring your own AI. It applies to jobs for you.** Nobody should have to type their resume twice.

![OpenSubmit filling in a job application by itself](docs/demo.gif)

*This is a practice form that behaves like Workday, with a made-up person. No real company was sent anything.*

You give your AI a job link. OpenSubmit opens it in Chrome on your computer, fills in what it knows from your resume, has your AI answer the rest, and reads every box back to check it. You look it over and press Submit.

It's free, and it uses the AI you already have: Claude Code, Codex, Google Antigravity, or a model running on your own computer.

> **Early version.** It has filled in real forms on Workday, Greenhouse, Lever, Ashby and Workable, with made-up details, right up to Submit. Nobody has sent a real application with it yet, so read everything before you do. See [what has been tested](docs/tested.md).

## Install

You need two things first:

- [Node.js](https://nodejs.org) 22 or newer (pick the "LTS" download)
- [Google Chrome](https://www.google.com/chrome)

Then open a terminal (Terminal on a Mac, PowerShell on Windows) and paste this:

```
npx --allow-remote=all https://github.com/sanathmahesh/OpenSubmit/archive/refs/heads/main.tar.gz setup
```

If it asks "Ok to proceed?", type `y`. Setup connects Claude Code, Codex and Antigravity if you have them, asks for your resume, and asks the questions most forms repeat. Press Enter to skip any of them.

<details>
<summary>Or install from a copy of the code</summary>

```
git clone https://github.com/sanathmahesh/OpenSubmit.git
cd OpenSubmit
npm install
node src/cli.js setup
```

Keep the folder: your AI runs OpenSubmit from there.
</details>

OpenSubmit is not on npm yet, so `npx opensubmit` won't work.

## Your first application

**With Claude Code, Codex or Antigravity.** Open a new terminal, start `claude`, `codex` or `agy` (or open the Antigravity app, and [allow OpenSubmit's tools](docs/applying.md#use-antigravity) when it asks), and say these one at a time:

1. **"Set up my OpenSubmit profile from my resume."** It shows you what it found. Nothing is saved until you say it's right.
2. **"Use OpenSubmit to apply to this job: (link)"** Chrome opens and the form fills in. If a question needs you, it asks. You can also paste many links at once, and it works through them one by one.
3. **Read it over in Chrome and press Submit.**

**With a model on your own computer.** Start [Ollama](https://ollama.com), [LM Studio](https://lmstudio.ai) or llama.cpp with a model loaded, then run the line below. [Which models work well](docs/applying.md#use-a-model-on-your-own-computer).

```
~/.opensubmit/opensubmit apply "https://the-job-link"
```

It also works with [any app that supports MCP](docs/applying.md#use-another-ai-app), or [with no AI](docs/applying.md#use-no-ai), filling in only the basics.

## What else it can do

- **[Find the jobs](docs/finding-jobs.md).** Say "Night shift ICU nurse near Pittsburgh, no management. Find jobs and apply to the best ones." It looks through about 65,000 employer job boards and the web, and scores how well each job fits.
- **[Fit your resume to each job](docs/applying.md#a-resume-for-each-job).** It can reorder and reword your resume but not add to it, and you see every change first. Keep [more than one](docs/applying.md#more-than-one-resume) and the best fit is used.
- **[Run every day by itself](docs/daily-runs.md).** `~/.opensubmit/opensubmit schedule 8:00` looks for new jobs, fills in the ones that fit and leaves you a summary.
- **[Show every application in one place](docs/applying.md#see-every-application).** Tell your AI "show my applications", or run `~/.opensubmit/opensubmit tracker`.
- **[Make accounts and sign in](docs/applying.md#the-questions-setup-asks)** when a company wants one, if you say yes in setup.
- **[Work on sites it has never seen](docs/applying.md#sites-it-doesnt-know).** Your AI finds its way to the form, with limits on what it may press.

## What it won't do

- **Press Submit**, unless you switch that on. Setup asks you once, and you can change it later with `~/.opensubmit/opensubmit auto-submit on` or `off`. Only you can switch it on, by typing `yes` in a terminal. Even then it stops if anything is blank, wrong or needs you.
- **Show a password to your AI.** Each account gets its own random password, kept in your computer's keychain and typed only on that exact site.
- **Read your mail without being told to.** Emailed codes are yours to enter unless you connect an inbox. Then it is opened read-only while a sign-in waits, and your AI never sees any of it.
- **Get past a CAPTCHA.** It hands it to you.
- **Make up an answer** on visas, background checks, salary, relocation, gender, race, disability or veteran status. It only reuses what you typed yourself, when the question clearly matches.
- **Agree to anything unusual.** If you allow it in setup, it ticks ordinary application terms and privacy boxes and logs their exact words. Arbitration, a non-compete, marketing or a signature is always left to you.
- **Pick something "close enough"** when a list doesn't have the right choice. It leaves the box blank and tells you.

AI can still get things wrong. Read the whole application before you press Submit.

## Your files stay with you

Everything is in one folder on your computer, `.opensubmit` in your home folder:

| What | Where |
| --- | --- |
| Your profile | `profile.json` |
| Answers to ordinary questions. Ones you gave or confirmed are reused, ones your AI worked out wait for you to check | `answers.json` |
| How each application went. See it with `~/.opensubmit/opensubmit results` | `jobs/results.json` |
| What you told it that isn't in your resume, and questions still waiting for you | `jobs/facts.json`, `jobs/questions.json` |
| The steps that worked on each site | `jobs/learned.json` |
| Your visa, salary and personal answers. Change them with `~/.opensubmit/opensubmit answers` | `standing.json` |
| Every application: questions, answers, who answered, and a picture | `applications/` |
| Chrome's sign-ins for job sites | `browser/` |

OpenSubmit has no server and sends us nothing. If you use Claude Code, Codex or Antigravity, that AI sees your resume, profile and the questions, the same as anything else you show it. With a local model they stay on your computer.

Answers about gender, race, disability and veteran status are left out of the log and blacked out in the pictures. The rest is private too, so don't share this folder or post pictures from it.

To see what you've applied to and anything that looks off:

```
~/.opensubmit/opensubmit log
```

## If something goes wrong

| Problem | Try this |
| --- | --- |
| `npx` or `node` is not found | Install [Node.js](https://nodejs.org), then open a new terminal |
| Your AI doesn't know about OpenSubmit | Close it and start it again. If that doesn't help, run setup again |
| Chrome is missing or won't open | Install Chrome, or set `OPENSUBMIT_CHROME` to the full path of the Chrome program |
| Chrome won't open a second time | Close the Chrome window OpenSubmit opened earlier. Only one can run at a time |
| Your resume has no readable text | It's probably a scan. Export it as a PDF from Word or Google Docs |
| "No local model is running" | Start Ollama or LM Studio and load a model first |
| A form fills in wrong | Fix the box yourself in Chrome, then [tell us about it](https://github.com/sanathmahesh/OpenSubmit/issues/new/choose) without your real answers |

**To update,** run `~/.opensubmit/opensubmit update`.

**To remove it:**

1. If you set up daily runs or connected an inbox, run `~/.opensubmit/opensubmit schedule off` and `~/.opensubmit/opensubmit mail off`.
2. If it made accounts for you, `~/.opensubmit/opensubmit accounts` lists them. Their passwords are in your keychain under "OpenSubmit", so save the ones you want to keep.
3. Run `claude mcp remove --scope user opensubmit` or `codex mcp remove opensubmit`. For Antigravity, run `agy mcp remove opensubmit`, or delete `opensubmit` from `.gemini/config/mcp_config.json` in your home folder.
4. Delete the `.opensubmit` folder. That deletes your profile and your log too.

## Help out

The most useful thing you can do is [report a form it can't handle](https://github.com/sanathmahesh/OpenSubmit/issues/new/choose). To fix one, start with [CONTRIBUTING.md](CONTRIBUTING.md).

The job readers, the employer list and much of the job advice come from [career-ops](https://github.com/career-ops-hq/career-ops). [All credits](docs/finding-jobs.md#credits).

## License

OpenSubmit is source available, not open source. You can use, read, change and share it for free, including at work. You can't make it available to others in a commercial product or service that competes with it. Each version becomes plain MIT two years after it comes out.

The terms are in [LICENSE](LICENSE) (Functional Source License, FSL-1.1-MIT), and [docs/license.md](docs/license.md) explains them.
