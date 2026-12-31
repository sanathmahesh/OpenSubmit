# Applying to jobs

[Back to the README](../README.md)

Commands here start with `opensubmit`. Type `~/.opensubmit/opensubmit` instead, on Mac, Windows and Linux.

## The questions setup asks

Press Enter to skip any of them. You can change every answer later.

- **Visa, salary, relocation, background check and personal questions.** Your answers are reused when a form's question clearly matches. Anything else stops and asks you. Change them with `opensubmit answers`.
- **Ordinary terms.** If you say yes, OpenSubmit ticks three kinds of box for you: the application's or job site's terms, privacy notices, and "my answers are true". It keeps the exact words of each one in the log. A box that mentions anything else, such as arbitration, a non-compete, a background check or marketing, is always left to you, and so is a signature.
- **Accounts.** If you say yes, it makes an account and signs in when a company wants one. This is off until you switch it on, and `opensubmit auto-login off` stops it. Each account gets its own random password, kept in your computer's keychain. `opensubmit accounts` lists them.
- **Emailed codes.** It can read them from a separate Gmail you use for applications, read them from your normal Gmail, or leave them to you. `opensubmit mail connect` and `opensubmit mail off` change this.
- **Pressing Submit.** Off unless you type `yes`. Change it with `opensubmit auto-submit on` or `off`.

You still step in for a CAPTCHA, a code sent to your phone, or a sign-up page that asks something new. If the CAPTCHA is part of the form, everything else is filled in first and it is left for the end.

## Several jobs at once

Paste as many links as you like. With auto-submit off, each filled form stays open in its own Chrome tab while your AI goes on to the next one. Check each tab and press Submit there. OpenSubmit notices which ones you sent.

Keep your AI app open until you have sent them, because closing it closes Chrome too. If that happens, ask your AI to open the job again, and it fills the form in again. For jobs you pasted as a list or found with a search, `opensubmit finish` does this without an AI.

## Sites it doesn't know

OpenSubmit has special support for Workday, Greenhouse, Lever, Ashby and Workable. Support for SmartRecruiters and iCIMS is new, and no real form has been filled on either yet. On any other site, your own AI finds its way: it gets a numbered list of what's on the page and picks what to click, one step at a time, until it reaches the form. If that leads to a site OpenSubmit knows, the usual way takes over.

The same goes for the sites it knows. When a list won't open, a question is missed or a site has changed its page, your AI looks at the page and does that part itself. It can also ask for a picture of the page, with your personal answers blacked out, and it never gets one of a sign-in page.

The limits stay the same there, because code checks every step. The AI can't press anything that may send the application, type a password, answer a visa, salary or personal question for you, or follow a link out of a form you've started. If it isn't clear what a button does, it's left to you. So expect to help a little more often on these sites.

## Something your resume doesn't say

If a form asks, for example, for an RN license, OpenSubmit asks you once and keeps your answer for every later job. While it waits, that job is set aside and your AI carries on with others. When you answer, it goes back to the job and fills the form in again.

Your AI can't claim a license or certificate that neither your profile nor you have mentioned. Answers about visas and pay that you give in the chat are used for that one job only. If you type one on the [tracker page](#see-every-application), you can tick the box to use it for later jobs too, and it is saved with your setup answers. Run `opensubmit facts` to see what it has kept, and `opensubmit facts --forget "the question"` to remove one.

## Answers it uses again

An ordinary answer you gave yourself, such as your notice period, is filled in by itself on later forms that ask the same thing. An answer your AI worked out is not. It waits on the [tracker page](#see-every-application) under "Check these answers", where you say it is right, fix it, or say it should never be reused. Your AI can't confirm its own answers there.

If your AI passes on something you said in the chat, that counts as your answer. `opensubmit facts` lists everything it reuses, and `opensubmit facts --forget "the question"` removes one. Answers saved by an older version all need one check, because it didn't record who gave them.

## Faster on sites it has seen

When your AI finds its way through a new site, OpenSubmit keeps the steps that worked and does them itself next time. It keeps scrambled fingerprints of button and question names, never the words on the page and never your answers. If the site has changed, your AI takes over again.

## A resume for each job

Before your resume goes into a form, your AI can fit it to that job: the lines that matter most move up, and some get clearer words. You see every change and the finished PDF first, and nothing is used until you say yes. If the form takes a cover letter, it can write one the same way.

- **It can't add things.** Your titles, employers, dates and schools are copied from your profile. Every reworded line is checked by code against the same line in your resume, so a new skill, a different number, or "led" where you wrote "helped" is refused. Code can't judge meaning perfectly, so still read it.
- **Different work, different resumes?** Keep as many as you like. See [below](#more-than-one-resume).
- **You choose how much it changes.** `opensubmit tailoring full` rewords lines, `opensubmit tailoring light` only moves them or leaves them out, and `opensubmit tailoring off` sends your own file.
- **It uses its own simple layout**, not the design of your original. To send your own file for one job, just say so.
- What was sent, and every change, is kept in that application's folder.

The page designs come from [career-ops](https://github.com/career-ops-hq/career-ops).

## More than one resume

Run `opensubmit resumes open` and put your resumes in the folder that opens (PDF, .docx or .txt). You can also tell your AI "add this resume" with the file's path.

- **The best fit is picked for each job**, by comparing each resume with the job post on your computer. Clear file names like `data-analyst.pdf` help.
- **You can see and change it.** Your AI tells you which one it used and why. The tracker page shows it too, and lets you change it until the application is sent. `opensubmit resumes use data-analyst.pdf` uses one for every job, and `opensubmit resumes use best` goes back.
- **Employers never see your file name.** It goes out as `First_Last_Resume.pdf`.
- **Your profile still fills in the form.** A resume that lists a job your profile doesn't have, or gives it another title, is sent as it is and not reworded.
- A file without your name or email in it is left out, in case it's someone else's.

## See every application

Run `opensubmit tracker`, or tell your AI "show my applications". A page opens in your browser with every application, what was sent, and what is waiting for you.

- Change a status there, or tell your AI: "Acme invited me to an interview." You can also add notes, and jobs you applied to yourself, so OpenSubmit doesn't apply to them again.
- An application with no news for 60 days shows as "No reply".
- Only your computer can open the page, and other websites can't read it. It works while that command or your AI is open.

The statuses are [career-ops'](https://github.com/career-ops-hq/career-ops) own. OpenSubmit doesn't read your email for replies yet, so nothing moves to "Interviewing" by itself.

## See how it is going

Run `opensubmit results`, look at the top of the tracker page, or ask your AI. For every application it keeps, on your computer only: whether it was finished, why not if it wasn't, which answers were corrected, how often it needed you, how long it took, and the job site and AI. `--all` shows every application, and `--json` gives the same as data.

When you fix an answer or press Submit yourself in Chrome on the last page, OpenSubmit notices, as long as your AI app is still open. Changes you make on earlier pages count when your AI moves to the next page. Applications from before this was added aren't counted.

## Use a model on your own computer

Start [Ollama](https://ollama.com), [LM Studio](https://lmstudio.ai) or llama.cpp with a model loaded, then run:

```
opensubmit apply "https://the-job-link"
```

It makes your profile from your resume the first time. You see the model's answers before they go into the form, and questions about visas, salary or personal details never go to the model. If you have several models, choose one with `--model name`. Bigger models make fewer mistakes.

- **If each answer takes minutes,** your model probably writes out its thinking first. Pick one that doesn't. The one we tested, `ai/qwen3:4B-UD-Q4_K_XL` from Docker Hub, took about 7 seconds an answer without a graphics card.
- **For small models, use `apply`, not Codex.** Codex can run on a local model, but it sends the model a lot of text before the first step, which took over 5 minutes on that same computer.

## Use Antigravity

Setup connects Google Antigravity if it finds it. One connection covers the app, the code editor and the command line (`agy`). If Antigravity was open during setup, close it and start it again.

- **It asks before it uses a tool.** Allow OpenSubmit's tools when it does. You can choose to always allow them.
- **It has its own browser, and OpenSubmit doesn't use it.** Applications happen in OpenSubmit's Chrome window, with your sign-ins and the checks before Submit. If Antigravity opens a job in its own browser, tell it: "Use OpenSubmit's tools for this."

## Use another AI app

Any app that supports MCP can use it. Setup prints the lines to add to the app's settings.

## Use no AI

`opensubmit fill "https://the-job-link"` fills in the basics from your profile and leaves the rest to you.
