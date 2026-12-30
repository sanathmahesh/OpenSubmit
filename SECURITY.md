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
- `applications/`: questions, answers and pictures of each application. Answers about gender, race, disability and veteran status are left out
- `browser/`: a Chrome profile, which includes sign-ins for job sites

OpenSubmit never asks for or stores passwords or one-time codes. It has no server of its own. The AI a person connects sees their profile, resume text and the questions.
