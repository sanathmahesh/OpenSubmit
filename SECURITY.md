# Security

## Report a problem

Please don't open a public issue for a security problem. Use [Report a vulnerability](https://github.com/sanathmahesh/OpenSubmit/security/advisories/new) instead, which only the maintainers can see. Leave out real passwords, resumes and answers.

These matter most:

- Getting OpenSubmit to press Submit when the person didn't switch that on
- A job page that gets the AI to follow its instructions
- Reading or sending a person's files, sign-ins or answers somewhere they shouldn't go

## What is stored, and where

Everything is in the `.opensubmit` folder in the person's home folder. It is not encrypted, so anyone who can read that person's files can read it.

- `profile.json`, `answers.json` and `config.json`: contact details, work history, ordinary answers and settings
- `standing.json`: the visa, salary, gender, race, disability and veteran answers the person chose to save, readable only by their own account
- `jobs/facts.json` and `jobs/questions.json`: facts the person gave when asked, and questions still open. A visa or pay answer given this way stays there until that job is finished, and the AI sees it. It goes into `standing.json` only when the person types it on the tracker page and ticks the box for later jobs, never through the AI. Personal questions are never put there
- `jobs/results.json`: how each application went, with the site, the AI, the time and why it stopped. It holds the old and new words of an answer that was corrected, but never those of a gender, race, disability or veteran question
- `jobs/learned.json`: which steps worked on each site, as hashes of button and question names. A name could be guessed from its hash, but there are no answers in it
- `applications/`: questions, answers and pictures of each application. Answers about gender, race, disability and veteran status are left out
- `jobs/`: jobs found, plus the status and notes of each application
- `browser/`: a Chrome profile, which includes sign-ins for job sites

If the person connects a Gmail inbox, OpenSubmit reads emailed sign-in codes and links from it. It opens the inbox read-only, only while a sign-in is waiting, looks only at mail that arrived since then, and uses a link only on that exact site and a code only if Gmail confirmed that the site, or the hiring system behind it, sent it. Mail never goes to the AI, the log, pictures or error messages. The Google app password it uses opens the whole mailbox and is kept in the system keychain, so a separate address for applications is safer. Without an inbox, codes are left to the person. If the person turns on automatic sign-in, it makes a random password for each job site account, keeps it in the system keychain (macOS Keychain, Windows Credential Manager, or Secret Service on Linux) and types it only on that exact site, over https. It makes accounts only on the job's own site or a hiring system it knows, and never touches Google, LinkedIn, Microsoft, Apple or Facebook logins. Some of those systems, such as Auth0 and Okta, rent sign-in pages to anyone, so a fake employer could use one. It would get the email, name and phone number, as it would from an application, and a password that works nowhere else. Passwords never go to the AI, the log, pictures or error messages. This protects them from job sites and from the tools OpenSubmit gives the AI. It can't protect them from another program running as the same user, and an AI that may run any command on the computer is one of those. It has no server of its own. The AI a person connects sees their profile, resume text and the questions.

## What it can and can't read

**Your saved passwords in Chrome: no.** OpenSubmit starts Chrome with its own separate profile, in `.opensubmit/browser`. It never opens your normal Chrome profile, so it doesn't see the passwords, sign-ins, history or cookies there. Saving passwords and Chrome sync are switched off in its own profile.

**Your keychain: only its own entries.** It asks the keychain for one entry at a time, by name, under the service name "OpenSubmit": the passwords it made or you gave it, and the Gmail app password if you connected an inbox. It has no code that lists the keychain or asks for another app's entry. Chrome, not OpenSubmit, also uses its own "Chrome Safe Storage" key there to lock its cookies.

**Files.** The code reads its own folder, the settings of Claude Code, Codex and Antigravity when setup connects to them, your resume, and a file you or your AI name: a resume to read, a saved email, or a file to upload. It only uploads documents and pictures, and nothing from a hidden folder, whatever the AI says. The AI app itself, such as Claude Code, has its own access to your files, with its own permission settings.

**What is still a risk.** The AI tells OpenSubmit when an answer was yours. While you use it yourself, a job page that fools the AI could make it say so wrongly, so read an application before it is sent. In daily runs code decides that, not the AI. And any program running as you can do what you can do, which includes your AI if you let it run any command.

## Packages it uses

Setup and update install the exact packages in `package-lock.json`, each checked against its fingerprint, and run none of their install scripts. `npx` itself fetches a temporary copy first, where packages below the ones OpenSubmit names can be newer. Updates come from the main branch, so whoever can change that branch can change what people run.

## The applications page

`opensubmit tracker` shows the log on a page served from the person's own computer. It listens on 127.0.0.1 only, on a new port each time. Reading anything needs a random key that is swapped for a link that works once, and is sent as a header, not a cookie. Requests that use another host name, or come from another site, are refused, so a website open in the same browser can't read it. Like the files themselves, it can't be protected from a program running as the same user, or from a browser extension the person allowed to read every page.
