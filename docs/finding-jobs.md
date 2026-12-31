# Finding jobs

[Back to the README](../README.md)

Commands here start with `opensubmit`. Type `~/.opensubmit/opensubmit` instead, on Mac, Windows and Linux.

Tell your AI what you want in your own words, for any kind of work: "Night shift ICU nurse near Pittsburgh, no management. Find jobs and apply to the best ones." Your AI then:

- works out the titles employers use for that work, and shows you the search before it starts;
- has OpenSubmit look through about 65,000 employer job boards (Greenhouse, Lever, Ashby, Workday and 27 other systems), 22 open job feeds, and four GitHub lists for internships and new grads;
- searches the web for employers near you that those boards miss, such as hospitals, schools and warehouses. OpenSubmit finds the job board behind each careers page and keeps it for next time;
- reads the jobs and scores how well each one fits what you said.

With only a model on your own computer, there is no web search. Run `opensubmit search "warehouse work near Tulsa, OK, $18 an hour or more"`, then `opensubmit find`, then `opensubmit judge`.

- The first good matches show up in a minute or two, and your AI can start applying to them right away. The rest of the first search takes hours and goes on by itself while the chat is open. It picks up where it stopped, and reads each board at most once a day.
- It looks at the likeliest employers first: ones named after your town, and ones like those that already had your kind of work.
- Already have links? Paste them all into the chat, up to 500 at once, or run `opensubmit add <link> <link>`. They are queued ahead of what the search finds, whatever their score, and you don't need a saved search. A daily limit still counts if you set one.
- Every job gets a score from 0 to 100, and it applies to every one at 70 or above. There is no limit on how many it applies to, in a day or at one company, though your AI plan may have limits of its own.
- To reach further, use `opensubmit search --stretch some` (from 55, and one level up) or `--stretch far` (from 40, and one level up or down). Whatever you ruled out stays out, and your AI is told to give 0 to a job that needs a license or degree you don't have.
- If you want a limit, set one: `opensubmit search --daily_cap 20 --company_cap 3`. Take it off again with `opensubmit search --daily_cap none`.
- The same job goes out once, even if it is listed in several places.
- Adzuna (every kind of work, 19 countries) and USAJOBS (US government) need a free key in your name. Add one with `opensubmit source`.
- Some employers block automated reading. OpenSubmit doesn't work around that: it tells your AI, which looks for their openings on the web instead.
- It always lists the sources that failed or that it can't read, so you know what's missing.
- A LinkedIn or Indeed link works too, without opening those sites. OpenSubmit looks for the same job on the employer's own board. Many of these links don't say which job they are, so it asks you for the title and the company. If the employer isn't on a board it knows, your AI searches the web for the posting.
- LinkedIn limits accounts that use tools like this, so OpenSubmit never opens it. It works out which LinkedIn job alerts fit your search and gives you a link to turn on each one. Then save each alert email as a file (in Gmail: the three dots, then Download message) and give it to your AI or run `opensubmit add <file>`. Pasting works too, but it can lose the links. Alerts only cover what LinkedIn matches and emails, not every job. If the employer has its own board, OpenSubmit applies there.

## Credits

The job readers and the employer list come from [career-ops](https://github.com/career-ops-hq/career-ops) (MIT and CC BY 4.0), and so does much of the advice your AI gets on titles and scoring. Details are in [src/vendor/career-ops](../src/vendor/career-ops/README.md). The student and new-grad lists are by [vanshb03](https://github.com/vanshb03/New-Grad-2027) (MIT) and Zapply ([new grad](https://github.com/zapplyjobs/New-Grad-Jobs-2027), [internships](https://github.com/zapplyjobs/Internships-2027)). Adzuna results are [Jobs by Adzuna](https://www.adzuna.com).
