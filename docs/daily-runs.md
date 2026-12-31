# Daily runs

[Back to the README](../README.md)

Commands here start with `opensubmit`. Type `~/.opensubmit/opensubmit` instead, on Mac, Windows and Linux.

```
opensubmit schedule 8:00
```

Every day at that time it looks for new jobs, applies to the ones that fit and leaves you a short summary. Add `--days weekdays` for fewer days, or `--with codex` or `--with antigravity` to choose the AI. Antigravity needs its command line, `agy`, signed in. The app alone can't do daily runs. `opensubmit schedule off` stops it.

- Your computer has to be on, with you logged in. If it was asleep or off, the run starts when you're back that day. A closed laptop pauses it.
- With auto-submit off, it fills applications in and sends nothing. With it on, it sends the ones that need nothing from you.
- There is no limit on how many it applies to unless you [set one](finding-jobs.md). A run stops after about six hours of applying, and the rest wait for the next one.
- Anything that needs you is set aside. `opensubmit finish` opens each one again, already filled in, and asks only what's missing. If a job needed a fact your profile doesn't have, such as a license, `finish` asks you for it, and a later run goes on with that job. `opensubmit summary` shows what the last run did.
- Your AI also looks on the web for employers the job boards miss, and judges how well each job fits. That part can read the web, so it never sees your profile or a form.
- Each job gets a fresh start of your own Claude Code, Codex, Antigravity or local model, with OpenSubmit's form tools only: no files, no commands and no web access. It can't answer as if it were you, and it sends your own resume (the best fit, if you keep [more than one](applying.md#more-than-one-resume)), not a reworded one, unless you ran `opensubmit tailoring review off`.
- Setting it up tries everything once, without applying to anything, so you find out about a missing sign-in or permission then and not at 8 in the morning.

Antigravity keeps its own record of every conversation, runs included, in `.gemini/antigravity-cli` in your home folder.

**Your AI plan.** Runs use the AI's own sign-in and count towards your plan's limits. Anthropic says [`claude -p` draws from your subscription's limits](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan), which [assume ordinary, individual use](https://code.claude.com/docs/en/legal-and-compliance). OpenAI [recommends an API key for automatic runs](https://learn.chatgpt.com/docs/auth/ci-cd-auth.md). Google's [Antigravity terms](https://antigravity.google/terms/) allow running its own command line with nobody there, and connecting tools like this one. They don't say how much of that is fine, and breaking them can suspend your Antigravity access. A model on your own computer has no such limits. These rules change, so check them yourself.
