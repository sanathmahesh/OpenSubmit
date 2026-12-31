# From career-ops

Copied from https://github.com/career-ops-hq/career-ops at commit `281d382958c9fb5f15ba66e8decbe111ee43306b` by `scripts/update-career-ops.mjs`. Don't edit by hand.

- The code is under the MIT license in `LICENSE`, not the license of the rest of OpenSubmit.
- `boards.tsv.gz` is the Employer registry by the career-ops contributors, CC BY 4.0, https://github.com/career-ops-hq/career-ops. See `BOARDS-LICENSE` and `BOARDS-THIRD-PARTY-NOTICES.md`.

`posting-guard.mjs` is career-ops' port of `posting_guard.py` from https://github.com/MadsLorentzen/ai-job-search, also MIT. The search steps in `src/jobs/task.js` are adapted from career-ops' `modes/titles.md`, `modes/scan.md` and `modes/_shared.md`.

Changes: only the readers and page designs OpenSubmit uses are here, and cli-launch.mjs, which starts an AI program safely on Windows. The employer list keeps the job system, address and name of each board, without retired boards or boards on rippling, bamboohr, icims, ukg, ultipro. Every request says it comes from OpenSubmit; the parts that made requests look like a browser are switched off. The application statuses in `templates/states.json` are `templates/states.yml`, kept as JSON. The hosted career-ops job map is not used.
