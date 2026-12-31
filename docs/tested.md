# What has been tested

[Back to the README](../README.md)

Nothing is listed as working here unless someone tried it. If you try something marked "not yet", [tell us how it went](https://github.com/sanathmahesh/OpenSubmit/issues/new/choose), without your real answers.

| What | Tested? |
| --- | --- |
| Filling a whole practice form that copies Workday's quirks | Yes, by automatic tests |
| A real Workday form | Yes, three real Adobe jobs, filled with made-up details up to the review page. Never sent |
| Making an account or signing in on a real site | Not yet. Only on made-up sites |
| Reading an emailed code from a real inbox | Not yet |
| Stopping before Submit when something is off | Yes, on the practice form |
| Greenhouse, Lever, Ashby and Workable forms | Yes. 59 open jobs at 59 companies, filled with made-up details up to Submit, which was blocked. 56 were filled completely. The other three left a list for the AI to choose from. None was sent, and their CAPTCHAs are untested |
| SmartRecruiters forms | Only a made-up practice form. On two real jobs it reached the application, met a CAPTCHA and stopped for the user, as it should |
| iCIMS forms | Only a made-up practice form. No real one has been opened yet |
| Sites it doesn't know | Partly. 18 of those real forms again, with OpenSubmit's special support for them switched off: 14 were filled completely by the general way alone. An AI worked one real form by hand like that, up to Submit, and was refused when it tried to press it. A company's own careers site has not been tried yet |
| Reading PDF and Word resumes | Yes, on a made-up resume |
| Making a profile with a small local model (Qwen3 4B in Ollama) | Yes, on one made-up resume. It made a few mistakes, and the checks caught some of them, so read it before you save |
| A whole practice form with a small local model (Qwen3 4B in Ollama, using `apply`) | Yes, in about 50 seconds without a graphics card |
| LM Studio and llama.cpp | Not yet |
| Codex using OpenSubmit's tools | Yes, with a local model |
| Claude Code, Codex or Antigravity doing a whole application with their usual models | Not yet |
| Connecting Antigravity | Partly. Its real command line, on Linux, reads what setup writes and starts OpenSubmit. Not yet in the app or the code editor, or on a Mac or Windows |
| A scheduled run with the real Claude Code, Codex and Antigravity programs | Partly. They worked through a practice form with nobody there, with a pretend model giving set answers. Not yet with a signed-in account. Antigravity was only tried on Linux, and whether it can open web pages while looking for jobs is not known yet |
| The applications page | Yes, in Chrome on Linux with made-up applications, including another website trying to read it. Opening it from an AI, or on a Mac or Windows, is not tried by hand yet |
| Sending a real application | Not yet |
| Counting how each application went, and noticing when you correct or submit in Chrome | Yes, on the practice form. Not yet on a real application |
| Installing on Windows, and filling the practice form there | Yes, by automatic tests. Nobody has used it on their own Windows computer yet |
| Installing on a Mac, and filling the practice form there | Yes, by automatic tests. Nobody has told us how it went on their own Mac yet |
