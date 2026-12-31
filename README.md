# OpenSubmit

**Bring your own AI. It applies to jobs for you.** Nobody should have to type their resume twice.

![OpenSubmit filling in a job application by itself](docs/demo.gif)

*This is a practice form that behaves like Workday, with a made-up person. No real company was sent anything.*

You give your AI a job link. OpenSubmit opens it in Chrome on your computer, fills in what it knows from your resume, has your AI answer the rest, and reads every box back to check it. You look it over and press Submit.

It's free, and it uses the AI you already have: Claude Code, Codex, or a model running on your own computer.

> **Early version.** It works on practice forms. See [what has been tested](#what-has-been-tested) before you rely on it.

## Install

You need two things first:

- [Node.js](https://nodejs.org) 22 or newer (pick the "LTS" download)
- [Google Chrome](https://www.google.com/chrome)

Then open a terminal (Terminal on a Mac, PowerShell on Windows) and paste this:

```
npx --allow-remote=all https://github.com/sanathmahesh/OpenSubmit/archive/refs/heads/main.tar.gz setup
```

If it asks "Ok to proceed?", type `y`. Setup checks Chrome, connects OpenSubmit to Claude Code and Codex if you have them, asks for your resume, and asks the visa, salary and personal questions most forms repeat. You can skip any of them. To update later, run `~/.opensubmit/opensubmit update`.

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

## Use it

### With Claude Code or Codex

Open a new terminal, start `claude` or `codex`, and say:

1. **"Set up my OpenSubmit profile from my resume."** It shows you what it found and points out anything that isn't in your resume. Nothing is saved until you say it's right.
2. **"Use OpenSubmit to apply to this job: (link)"**

Visa, salary and personal questions use the answers you gave during setup. If a form asks something those don't clearly cover, it stops and asks you. If a company wants an account, on Workday or another job site, OpenSubmit can make it and sign in for you, if you say yes during setup. Setup also asks how to handle the codes some companies email: read them from a separate Gmail you use for applications, read them from your normal Gmail, or leave them to you. You only step in for things it can't do, such as a CAPTCHA, a code sent to your phone, or a sign-up page that asks something new.

### On a site it doesn't know

OpenSubmit has special support for Workday, Greenhouse, Lever, Ashby and Workable. Support for SmartRecruiters and iCIMS is new and has only been tried on practice forms. On any other site, your own AI finds its way: it gets a numbered list of what's on the page and picks what to click, one step at a time, until it reaches the form. If that leads to a site OpenSubmit knows, the usual way takes over.

The limits stay the same there, because code checks every step. The AI can't press anything that may send the application, type a password, answer a visa, salary or personal question for you, or follow a link out of a form you've started. If it isn't clear what a button does, it's left to you. So expect to help a little more often on these sites.

### When a job needs something your resume doesn't say

If a form asks, for example, for an RN license, OpenSubmit asks you once and keeps your answer for every later job. While it waits, that job is set aside and your AI carries on with others. When you answer, it goes back to the job and fills the form in again.

Your AI can't claim a license or certificate that neither your profile nor you have mentioned. Answers about visas and pay that you give in the chat are used for that one job only. If you type one on the [tracker page](#see-every-application-in-one-place), you can tick the box to use it for later jobs too, and it is saved with your setup answers. Run `~/.opensubmit/opensubmit facts` to see what it has kept, and `facts --forget "the question"` to remove one.

### It gets faster on sites it has seen

When your AI finds its way through a new site, OpenSubmit keeps the steps that worked and does them itself next time. It keeps scrambled fingerprints of button and question names, never the words on the page and never your answers. If the site has changed, your AI takes over again.

### With a model on your own computer

Start [Ollama](https://ollama.com), [LM Studio](https://lmstudio.ai) or llama.cpp with a model loaded, then run:

```
~/.opensubmit/opensubmit apply "https://the-job-link"
```

It makes your profile from your resume the first time. You see the model's answers before they go into the form, and questions about visas, salary or personal details never go to the model. If you have several models, choose one with `--model name`. Bigger models make fewer mistakes.

- **If each answer takes minutes,** your model probably writes out its thinking first. Pick one that doesn't. The one we tested, `ai/qwen3:4B-UD-Q4_K_XL` from Docker Hub, took about 7 seconds an answer without a graphics card.
- **For small models, use `apply`, not Codex.** Codex can run on a local model, but it sends the model a lot of text before the first step, which took over 5 minutes on that same computer.

### With another AI app

Any app that supports MCP can use it. Setup prints the lines to add to the app's settings.

### With no AI

`~/.opensubmit/opensubmit fill "https://the-job-link"` fills in the basics from your profile and leaves the rest to you.

## Let it find the jobs

Tell your AI what you want in your own words, for any kind of work: "Night shift ICU nurse near Pittsburgh, no management. Find jobs and apply to the best ones." Your AI then:

- works out the titles employers use for that work, and shows you the search before it starts;
- has OpenSubmit look through about 65,000 employer job boards (Greenhouse, Lever, Ashby, Workday and 27 other systems), 22 open job feeds, and four GitHub lists for internships and new grads;
- searches the web for employers near you that those boards miss, such as hospitals, schools and warehouses. OpenSubmit finds the job board behind each careers page and keeps it for next time;
- reads the jobs and scores how well each one fits what you said.

With only a model on your own computer, there is no web search. Run `opensubmit search "warehouse work near Tulsa, OK, $18 an hour or more"`, then `find`, then `judge`.

- The first full search takes hours. It carries on where it stopped, and reads each board at most once a day.
- Every job gets a score from 0 to 100, and it applies to every one at 70 or above. There is no limit on how many it applies to, in a day or at one company, though your AI plan may have limits of its own.
- To reach further, use `search --stretch some` (from 55, and one level up) or `--stretch far` (from 40, and one level up or down). Whatever you ruled out stays out, and your AI is told to give 0 to a job that needs a license or degree you don't have.
- If you want a limit, set one: `search --daily_cap 20 --company_cap 3`. Take it off again with `--daily_cap none`.
- The same job goes out once, even if it is listed in several places.
- Adzuna (every kind of work, 19 countries) and USAJOBS (US government) need a free key in your name. Add one with `opensubmit source`.
- Some employers block automated reading. OpenSubmit doesn't work around that: it tells your AI, which looks for their openings on the web instead.
- It always lists the sources that failed or that it can't read, so you know what's missing.
- LinkedIn limits accounts that use tools like this, so OpenSubmit never opens it. It works out which LinkedIn job alerts fit your search and gives you a link to turn on each one. Then save each alert email as a file (in Gmail: the three dots, then Download message) and give it to your AI or run `add <file>`. Pasting works too, but it can lose the links. Alerts only cover what LinkedIn matches and emails, not every job. If the employer has its own board, OpenSubmit applies there.

The job readers and the employer list come from [career-ops](https://github.com/career-ops-hq/career-ops) (MIT and CC BY 4.0), and so does much of the advice your AI gets on titles and scoring. Details are in `src/vendor/career-ops/README.md`. The student and new-grad lists are by [vanshb03](https://github.com/vanshb03/New-Grad-2027) (MIT) and Zapply ([new grad](https://github.com/zapplyjobs/New-Grad-Jobs-2027), [internships](https://github.com/zapplyjobs/Internships-2027)). Adzuna results are [Jobs by Adzuna](https://www.adzuna.com).

## A resume for each job

Before your resume goes into a form, your AI can fit it to that job: the lines that matter most move up, and some get clearer words. You see every change and the finished PDF first, and nothing is used until you say yes. If the form takes a cover letter, it can write one the same way.

- **It can't add things.** Your titles, employers, dates and schools are copied from your profile. Every reworded line is checked by code against the same line in your resume, so a new skill, a different number, or "led" where you wrote "helped" is refused. Code can't judge meaning perfectly, so still read it.
- **You choose how much it changes.** `tailoring full` rewords lines, `tailoring light` only moves them or leaves them out, and `tailoring off` sends your own file.
- **It uses its own simple layout**, not the design of your original. To send your own file for one job, just say so.
- What was sent, and every change, is kept in that application's folder.

The page designs come from career-ops too.

## Let it run by itself

```
~/.opensubmit/opensubmit schedule 8:00
```

Every day at that time it looks for new jobs, applies to the best ones and leaves you a short summary. Add `--days weekdays` for fewer days, or `--with codex` to choose the AI. `schedule off` stops it.

- Your computer has to be on, with you logged in. If it was asleep or off, the run starts when you're back that day. A closed laptop pauses it.
- Your daily limit and your auto-submit choice still count. With auto-submit off, it fills applications in and sends nothing.
- Anything that needs you is set aside. `finish` opens each one again, already filled in, and asks only what's missing. If a job needed a fact your profile doesn't have, such as a license, `finish` asks you for it, and a later run goes on with that job. `summary` shows what the last run did.
- Your AI also looks on the web for employers the job boards miss, and judges how well each job fits. That part can read the web, so it never sees your profile or a form.
- Each job gets a fresh start of your own Claude Code, Codex or local model, with OpenSubmit's form tools only: no files, no commands and no web access. It can't answer as if it were you, and it sends your own resume, not a reworded one, unless you ran `tailoring review off`.
- Setting it up tries everything once, without applying to anything, so you find out about a missing sign-in or permission then and not at 8 in the morning.

**Your AI plan.** Runs use the AI's own sign-in and count towards your plan's limits. Anthropic says [`claude -p` draws from your subscription's limits](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan), which [assume ordinary, individual use](https://code.claude.com/docs/en/legal-and-compliance). OpenAI [recommends an API key for automatic runs](https://learn.chatgpt.com/docs/auth/ci-cd-auth.md). A model on your own computer has no such limits. These rules change, so check them yourself.

## See every application in one place

Run `~/.opensubmit/opensubmit tracker`, or tell your AI "show my applications". A page opens in your browser with every application, what was sent, and what is waiting for you.

- Change a status there, or tell your AI: "Acme invited me to an interview." You can also add notes, and jobs you applied to yourself, so OpenSubmit doesn't apply to them again.
- An application with no news for 60 days shows as "No reply".
- Only your computer can open the page, and other websites can't read it. It works while that command or your AI is open.

The statuses are [career-ops'](https://github.com/career-ops-hq/career-ops) own. OpenSubmit doesn't read your email for replies yet, so nothing moves to "Interviewing" by itself.

## What it won't do

- **Press Submit**, unless you switch that on. Setup asks you once, and you can change it later with `~/.opensubmit/opensubmit auto-submit on` or `off`. Only you can switch it on, by typing `yes` in a terminal. Even then it stops if anything is blank, wrong or needs you.
- **Show a password to your AI.** Each account gets its own random password, kept in your computer's keychain and typed only on that exact site.
- **Read your mail without being told to.** Emailed codes are yours to enter unless you connect an inbox. Then it is opened read-only while a sign-in waits, and your AI never sees any of it.
- **Get past a CAPTCHA.** It hands it to you.
- **Make up an answer** on visas, background checks, salary, relocation, gender, race, disability or veteran status. It only reuses what you typed yourself, when the question clearly matches. It always asks you about consent and terms.
- **Pick something "close enough"** when a list doesn't have the right choice. It leaves the box blank and tells you.

AI can still get things wrong. Read the whole application before you press Submit.

## Your files stay with you

Everything is in one folder on your computer, `.opensubmit` in your home folder:

| What | Where |
| --- | --- |
| Your profile | `profile.json` |
| Answers to ordinary questions, so you aren't asked twice | `answers.json` |
| What you told it that isn't in your resume, and questions still waiting for you | `jobs/facts.json`, `jobs/questions.json` |
| The steps that worked on each site | `jobs/learned.json` |
| Your visa, salary and personal answers. Change them with `~/.opensubmit/opensubmit answers` | `standing.json` |
| Every application: questions, answers, who answered, and a picture | `applications/` |
| Chrome's sign-ins for job sites | `browser/` |

OpenSubmit has no server and sends us nothing. If you use Claude Code or Codex, that AI sees your resume, profile and the questions, the same as anything else you show it. With a local model they stay on your computer.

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

To remove it, run `claude mcp remove --scope user opensubmit` or `codex mcp remove opensubmit`, then delete the `.opensubmit` folder. That deletes your profile and your log too.

## What has been tested

| What | Tested? |
| --- | --- |
| Filling a whole practice form that copies Workday's quirks | Yes, by automatic tests |
| Stopping before Submit when something is off | Yes, on the practice form |
| Greenhouse, Lever and Ashby forms | Yes, two real jobs on each, filled with made-up details up to Submit. Never sent, and their CAPTCHAs are untested |
| Workable forms | Yes, two real jobs, one filled up to Submit with made-up details. Never sent, and its CAPTCHA is untested |
| SmartRecruiters forms | Only a made-up practice form. On two real jobs it reached the application, met a CAPTCHA and stopped for the user, as it should |
| iCIMS forms | Only a made-up practice form. No real one has been opened yet |
| Sites it doesn't know | Partly. A made-up careers site, by automatic tests with set clicks. Also one real form each on Greenhouse, Lever and Ashby with their special support switched off: it filled the basics, left some lists and extra questions for the AI or you, and refused to press Submit. No AI has done a whole one yet |
| Reading PDF and Word resumes | Yes, on a made-up resume |
| Making a profile with a small local model (Qwen3 4B in Ollama) | Yes, on one made-up resume. It made a few mistakes, and the checks caught some of them, so read it before you save |
| A whole practice form with a small local model (Qwen3 4B in Ollama, using `apply`) | Yes, in about 50 seconds without a graphics card |
| LM Studio and llama.cpp | Not yet |
| Codex using OpenSubmit's tools | Yes, with a local model |
| Claude Code or Codex doing a whole application with their usual models | Not yet |
| A scheduled run with the real Claude Code and Codex programs | Partly. They worked through a practice form with nobody there, with a pretend model giving set answers. Not yet with a signed-in account |
| The applications page | Yes, in Chrome on Linux with made-up applications, including another website trying to read it. Opening it from an AI, or on a Mac or Windows, is not tried by hand yet |
| Sending a real application | Not yet |
| Installing on Windows, and filling the practice form there | Yes, by automatic tests. Nobody has used it on their own Windows computer yet |
| Installing on a Mac, and filling the practice form there | Yes, by automatic tests. Nobody has told us how it went on their own Mac yet |

## Help out

The most useful thing you can do is [report a form it can't handle](https://github.com/sanathmahesh/OpenSubmit/issues/new/choose). To fix one, start with [CONTRIBUTING.md](CONTRIBUTING.md).

[MIT license](LICENSE)
