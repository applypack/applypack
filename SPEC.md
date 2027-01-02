# ApplyPack — Spec (current state)

> Compact spec for the **current** system. Phase 1 spec is preserved as
> [SPEC-phase1.md](./SPEC-phase1.md) for historical context.

## Goal

Single-user, locally hosted job-search assistant. Pulls listings from
34 kinds of public source (twelve ATS vendors, twenty-one aggregators, any
RSS/Atom feed), classifies each through the AI engine chain (seven
backends, ADR 0013/0014) against every running **search profile** the
user edits in a small dashboard, and
fires Telegram or Discord alerts for matches. Designed to run continuously on a
laptop or VPS without babysitting, with all configuration editable
from the web UI (no SSH-and-restart).

## Architecture (one-line)

```
postgres ←─ worker (cron, fetchers, classifier, notifier)
postgres ←─ web    (Hono dashboard, read-mostly + settings writes)
```

Two separate Node processes: started by `npm start` beside a built-in
Postgres 16 (ADR 0054), or as two services of one docker-compose stack.
Both share the database and the Prisma client. The dashboard never
runs an HTTP server inside the worker; the worker never opens a web
port.

See [ARCHITECTURE.md](./ARCHITECTURE.md) for diagrams.

## Sources (34 kinds of source, the change watch, the rows you bring, and MANUAL)

| AtsType            | Shape         | Auth      | Notes                                           |
| ------------------ | ------------- | --------- | ----------------------------------------------- |
| GREENHOUSE         | per-company   | none      | `boards-api.greenhouse.io/v1/boards/<token>`    |
| LEVER              | per-company   | none      | `api.lever.co/v0/postings/<slug>`               |
| ASHBY              | per-company   | none      | `api.ashbyhq.com/posting-api/job-board/<org>`   |
| WORKABLE           | per-company   | none      | POST `apply.workable.com/api/v3/accounts/<slug>/jobs`, a page at a time (`nextPage` → `token`, at most 5 pages; a longer board is logged). List has **no description body** — Claude classifies on title alone. |
| SMARTRECRUITERS    | per-company   | none      | List + per-posting detail. 60 details/cycle. One list page of 100 (a single URL keeps its conditional request); a longer board's `totalFound` is logged. |
| RECRUITEE          | per-company   | none      | `<slug>.recruitee.com/api/offers/` — rich rows incl. description + salary |
| BREEZY             | per-company   | none      | `<slug>.breezy.hr/json?verbose=true` (`verbose` adds the description) |
| BAMBOOHR           | per-company   | none      | `<slug>.bamboohr.com/careers/list`. List-only: **no description, no date** (postedAt = first-seen). Unknown slug 302s to marketing site → `redirect: 'error'`. |
| PINPOINT           | per-company   | none      | `<slug>.pinpointhq.com/postings.json` — rich rows, **no date** (postedAt = first-seen) |
| RIPPLING           | per-company   | none      | List + per-job detail (`api.rippling.com/platform/api/ats/v1/board/<slug>/jobs`). 60 details/cycle; the list is cut at 1,000 rows, and the cut is logged. |
| TEAMTAILOR         | per-company   | none      | `<slug>.teamtailor.com/jobs.rss` (or a custom career domain as the token; private hosts refused) — `remoteStatus` (fully / hybrid / none) as the arrangement, `tt:locations` city + country name through the gazetteer, department and role in the head, full HTML; `jobs.json` beside it has ISO codes but no remote status, so the RSS is the feed read; an unknown slug is a 404 |
| PERSONIO           | per-company   | none      | `<slug>.jobs.personio.de/xml?language=en` — documented XML (`<workzag-jobs><position>`), parsed without a dependency; `office` + `additionalOffices` free text for the parser, sections of `jobDescriptions` as the description, employment / seniority / schedule / salary in its head, `createdAt` as the date; an unknown slug is a 307 to personio.com (refused as "no feed") |
| FEED               | per-company   | none      | A generic RSS / Atom job feed; the atsToken IS the feed URL, re-checked through the posting-URL guards on every tick. The rung below the vendor types — `watchlist/resolve.ts` only reaches it when no board resolves (ADR 0036) |
| CAREER_PAGE        | per-company   | none      | A careers page with nothing machine-readable on it; the atsToken is the page URL. **Never yields a job** — it hashes the page's text and reports that it changed (ADR 0036) |
| BROWSER_PAGE       | per-company   | none      | A careers page that draws its jobs in the browser (a loading shell: no board, no feed, almost no text); the atsToken is the page URL. **Never fetched** — the row is watched and inactive, and the user pastes the page's text to see what is new (TASKS N8) |
| FOLDER             | your folder   | none      | A folder on this computer that a tool writes files of rows into (`.json`, `.jsonl`, `.csv`, `.tsv`), or that the user saves postings into (`.html`, `.pdf`, `.docx`, `.txt`, `.md`, one a file); the atsToken is its absolute path, `sourceConfig` keeps what it holds, the name filter, the alerts and, for rows, the column mapping; `source_file` is the ledger of what was read. Read on the tick with **no request**: a new or changed file is read once, a file still being written waits, and nothing in the folder is ever written, moved or deleted. Rows carry many employers, each named on its row (ADR 0062) |
| IMPORT             | your file     | none      | Rows the user uploads on `/jobs/import` — a JSON array, JSON Lines, CSV or TSV; the atsToken is the source's name as a slug and `sourceConfig` keeps the column mapping the user confirmed. **Never fetched** and never active: the rows go through `processNormalizedJobs` once, at the import, and carry many employers, each named on its row (ADR 0062) |
| LARAJOBS_RSS       | aggregator    | none      | Single RSS, all jobs under one synthetic Company. The board's public feed has answered 404 since late 2026; six such reads switch the row off (ADR 0019 addendum 2026-12-26) |
| REMOTEOK           | aggregator    | none      | First array element is meta (`legal:`) — dropped via `slice(1)` |
| REMOTIVE           | aggregator    | none      | `?category=software-dev`; read no sooner than six hours apart, as its notice asks (`source-order.ts:pollIntervalFloorMs`) |
| CERULEAN           | aggregator    | none      | Luxury industry; **disabled by default**, offered on /companies only to a search whose resume or own words name that trade (ADR 0067); read at most every 4 h; descriptions are 300-character excerpts and say so; switched off by itself after six failed reads in a row, with a line on Companies → Quiet sources; the link is built from the slug and a redirect of the API is refused; every listing credits Cerulean and links to its page there |
| ARBEITNOW          | aggregator    | none      | EU-skewed; **disabled by default**              |
| DOU                | aggregator    | feed query (`category=PHP&remote`) | Ukraine's board via its RSS; one row per query; **disabled by default** (stage 3b) |
| DJINNI             | aggregator    | feed filter (`primary_keyword=PHP&employment=remote&region=UKR`) | Ukraine's marketplace via its RSS; location comes from the filter; **disabled by default** (stage 3b) |
| HN_HIRING          | aggregator    | none      | Algolia API → the latest "Ask HN: Who is hiring?"; added by the first monthly pull (or Run now), then read hourly |
| WEWORKREMOTELY     | aggregator    | none      | Per-category RSS, atsToken = category slug      |
| GOLANGPROJECTS     | aggregator    | none      | Single RSS; **disabled by default** (Go-only)   |
| JOBICY             | aggregator    | none      | RSS `?job_categories=dev`, custom `job_listing:` namespace |
| HN_JOBS            | aggregator    | none      | Algolia `tags=job` → individual YC posts, 14-day window; URLs feed discovery harvest |
| WORKINGNOMADS      | aggregator    | none      | `/api/exposed_jobs/` JSON, ~30 most recent, mixed categories |
| HIMALAYAS          | aggregator    | none      | `/jobs/api?limit=20` JSON (limit cap 20), all categories, salary folded into description; `nextCursor` followed back to the last good read less two hours (the first page is cached that long), ten pages at most |
| FOURDAYWEEK        | aggregator    | none      | `4dayweek.io/api/v2/jobs?page=N` (the robots-allowed versioned API), 25/page, cap 3 pages; salary arrives in minor units (÷100) |
| JOBTECH            | aggregator    | none      | `jobsearch.api.jobtechdev.se/search?<token>&published-after=<24 h, or back to the last good read + 1 h>&sort=pubdate-desc&limit=100` + offset pages (cap 10); the token is the filter string (seed: `occupation-field=apaJ_2ja_LuF` = Data/IT); `workplace_address` municipality + country, SE hint from the taxonomy country code, `text` description, deadline in the head; CC0 ads; seeded off |
| ADZUNA             | aggregator    | **your key** | `api.adzuna.com/v1/api/jobs/<cc>/search/1` with the user's app_id + app_key (Settings → Sources; ADR 0034), one row per market (`de`, `gb`, `pl` …), IT category, last day, 50 newest; polled four times a day (00/06/12/18 UTC) and at most ten rows — the 2 500/month limit; descriptions are snippets and say so; every displayed listing carries "Jobs by Adzuna"; errors redacted of the keys |
| FRANCETRAVAIL      | aggregator    | **your key** | `api.francetravail.io/partenaire/offresdemploi/v2/offres/search` with an OAuth client-credentials token (Settings → Sources; ADR 0034); the token is the filter (`codeROME=M1805`, `motsCles=…`), the fetcher adds `publieeDepuis=1`, `sort=1`, pages of 150 (cap 3); the offer is stored whole (`Job.sourcePayload`) and shown whole; the daily mirror (`jobs/france-travail-sync.ts`) re-checks every stored offer, deletes withdrawn ones or anonymises the user's own records; source + update date + licence link on every display; 4 calls/s |
| LANDINGJOBS        | aggregator    | none      | Atom `https://landing.jobs/feed` (~55 newest; the JSON API is robots-disallowed); `lj:city` / `lj:country` / `lj:remote_policy` (Full remote → REMOTE, Partial remote → HYBRID) as hints, company from `<author>`, the full HTML posting as the description; seeded off |
| DEVITJOBS          | aggregator    | none      | `https://<host>/rss` for germantechjobs.de / devitjobs.uk / devitjobs.nl (the token is the host, one row each); title `Role @ Company [salary]`; `content:encoded` sections Salary / Requirements / Responsibilities / Technologies; no city, no arrangement — the country hint is the site's; items older than 90 days skipped; both validators (ETag / Last-Modified) answer 304, which the shared conditional cache (`src/fetchers/conditional.ts`, ADR 0035) reads as "no change": no jobs that tick; seeded off |
| SOLIDJOBS          | aggregator    | none      | `solid.jobs/public-api/offers/IT?campaign=applypack&pageSize=500&pageIndex=N` (+ `X-Api-Version: 1.0`), cap 3 pages; Polish cities, `isRemote`/`isHybrid`, PLN salary + employment type + skills folded into the description; PL hint on every row; seeded off |

**Hard exclusions** — never added regardless of demand:
- LinkedIn / Indeed / Glassdoor (TOS, anti-bot, account ban risk)
- Workday (`*.myworkdayjobs.com`) — POST with dynamic facetCriteria, fragile per-company
- JobSpy / similar grey-zone scrapers
- Headless-browser scrapers of any kind
- Anything whose robots.txt refuses the path we'd call or bans AI agents —
  see the "Evaluated, not supported" table in
  [ADR 0005](./docs/adr/0005-no-linkedin-indeed-workday.md)
  (JustJoin.it, NoFluffJobs, NoDesk rejected there at F2)

## Pipeline

Per-tick flow inside `runFetchJob`:

```
runAllFetchers()         Company.active, minus AppSettings.disabledSources, minus rows
                         whose nextCheckAt is later than dueCutoff(now) (a manual run asks every row)
   ↓
NormalizedJob[]          unified shape (companyId, externalId, title, location, …)
                         + employer from an aggregator's own field (ADR 0056)
                         + locationHints where the feed has structured geodata (ADR 0031);
                         geo-filtered sources (Jobicy, Himalayas, 4dayweek) read the FetchContext —
                         the union of the running searches' countries + regions — instead of the whole feed
   ↓
anyBaseFilterReason()    admit if ANY running search admits it: a whole-word title hit on its
                         stackRequired OR roleTypes, no hit on its stackExclude, and a place and
                         arrangement that do not contradict its own (an unknown one passes)
   ↓
employerGate()           who hires, before any AI (ADR 0056): a muted company's posting is
                         turned away, and with the re-apply window on, one at a company applied
                         to inside it — no row, no call; the funnel counts both
   ↓
one query per batch      the batch's (companyId, externalId) pairs already stored are skipped
   ↓
classifyJob(input, profiles[], mode)   ONE call for every running search, on the engine's
   │                                   classifier model (Haiku 4.5 by default on the Claude engines)
   ├─ mode='single':    the full prompt only
   └─ mode='two_stage': a short prefilter first, the full prompt only on yes;
                                       a no is stored DISMISSED, unscored, with the prefilter's
                                       reason as its summary — the next tick meets it as a
                                       duplicate instead of paying the prefilter again
   ↓
{salary_min, salary_max, salary_currency, salary_period, location, levels, min_years,
 scores: [{profile_id, stack_used, stack_role, role_types, role_type, nice_used,
           excluded, off_stack, location_match, red_flags, summary}]}
   ↓
fitFromFacts()           the facts held to each search's own lists, then the fit score as
                         arithmetic (ADR 0064) — the model never writes the number
   ↓
buildVerdicts()          per-search decideDismissReason() against that search's thresholds;
mergeVerdicts()          the winner's numbers become Job.fitScore, every verdict a JobScore row
   ↓ dismissed only when every search dismissed it
Job(status=NEW) → one sendAlert(), named for the winner, routed to its notificationTargetId;
                  when canAlertNow says no (outside the window, or any time in digest mode), while
                  Alerts are off, or when every chat refused the send, the row is stamped
                  alertHeldAt instead, and deliverHeldAlerts() sends it on the first heartbeat
                  shouldDeliverHeld allows with Alerts on: inside the window, or at a digest hour.
                  With no active chat nothing is held: the row stays NEW on the dashboard
```

Every persisted Job also carries `workplace`, `countries`, `regions` and
`locationSource` — the structured reading of the location string by
`src/location.ts` (hints from the fetcher first, the parser for the rest);
the string itself is never rewritten (ADR 0031). `/jobs` filters on them
(`country=`, `workplace=`, `posted=`). `postedAtKnown` is false when the
source gave no date (a paste, a saved page, a row with no date column, a
board that publishes none): `postedAt` is then when the posting was first
seen, the job page says "First seen", and the Posted filter files it under
"Date unknown" instead of a window (#458).

The same inner loop is reused by `runHnHiringJob` (extracted into
`src/jobs/process-jobs.ts`).

### Search funnel

Every tick counts what happened to each posting it read, and why: the base
filter's gate (`filter.ts:baseFilterReason` — no title keyword, an excluded
word, an arrangement the search did not pick, a place outside its own; with
several searches, the one that got a posting furthest names the reason), the
duplicates, what the AI scored, why every search dismissed a scored posting
(the winner's `dismissReason`: fit, location, salary), what became a match
and what was alerted. The counters ride in the run's stats and are summed
per UTC day into `funnel_day` (`jobs/funnel-store.ts:addToFunnel`), which is
never pruned — the raw runs go after 90 days. The migration that created it
backfilled the days the stored runs covered, with the totals only.

`/runs` opens on the funnel over the last 7 and 30 days, the reasons in
words and, folded, what each source brought in 30 days (read off the jobs
themselves). The Overview carries its four stages under the matches chart,
for the range the chart shows; a "Fetch now" verdict names
the two gates that took the most, and the wizard's scoring pass says why the
rest did not match. None of it spends an AI call.

### The Overview's statistics

The Overview answers three questions without a click, none of them with an
AI call (`web/overview-stats.ts`):

- **What is where?** Four status cards — New, Alerted, Applied, Saved — each
  with its count, what took that status in the last 24 hours and the last
  fortnight as bars. A job counts on the day it took its status: the alert
  for an alerted job, the application for an applied one, the day it was
  found for the rest.
- **Is it finding more or fewer?** *Jobs matching your searches*: matches per
  day over 7, 30, 90 or 180 days (UTC days; the longer ranges in steps of 3
  and 6 days), the total, and the change against the equal range before — a
  percentage only when that range holds ten or more, and nothing when the
  install does not reach back that far. The series is `funnel_day.matched`,
  which outlives the jobs. Under it, the funnel's four stages for the same
  range.
- **What do the matches ask for?** *Jobs by stack*: the technologies of the
  running searches that the last 30 days' matches name (`Job.techMatch`), and
  the same list as the chart's **All stack** filter. Anything by technology
  reads the jobs, and a dismissed job's text is deleted after 30 days — so
  the filter covers 7D and 30D and is off beyond. A match here is a job that was
  scored and kept, or alerted or held before the user dismissed it.

Beside them: pipeline health (the latest run of each scheduled job), recent
activity (new jobs, matches and alerts in the last 24 hours, and the watched
companies) and the newest alerts. The chart is server-rendered SVG
(`web/chart-svg.ts`); `?range=` and `?stack=` ride in the URL.

## Cron schedule (in `TZ`, `UTC` by default)

node-cron runs every expression below in `config.TZ`: the `TZ` variable of
the environment or `.env`, `UTC` when unset. `mm` is this install's own
minute, hashed from `AppSettings.instanceId` so that every deployment does
not knock on the same board in the same second (ADR 0035); it applies to
the three jobs that reach somebody else's server.

One fetch runs at a time. Inside the worker, node-cron's `noOverlap` skips a
beat whose previous run is still going. Across processes, the fetch tick,
"Fetch now", `fetch-once.js` and the monthly HN pull take one Postgres
advisory lock (`src/jobs/fetch-lock.ts`); the one that cannot take it
records `overlap` and reads, sends and classifies nothing.

The cron list itself never changes. What the user picks on Settings →
General → Schedule is read by a pure gate (`src/user-schedule.ts`) at the
start of each beat, in the schedule's own time zone: `isFetchDue` decides
whether the fetch tick searches (a "no" is `outside-schedule` on /runs),
`canAlertNow` decides whether a fresh match is sent or held on
`Job.alertHeldAt` (held too while Alerts are off, or after every chat
refused it), `isDigestHour` decides whether the hourly recap beat does
anything, and `isFirstDigestHour` whether the stale-application beat does.
A beat that is not its digest hour writes no run row. An empty
`AppSettings.schedule` means every hour, around the clock, one message per
match and a recap at 09:00: the behaviour before v1.47.0. Its zone is `TZ`
until someone picks one; the press that ends setup stores the browser's zone
instead when the schedule is empty and `TZ` reads UTC
(`welcome-steps.ts:setupZone`, #643), and the flash says so.

| Cron expr    | Job                | What it does                                   |
| ------------ | ------------------ | ---------------------------------------------- |
| `mm * * * *` | fetch              | full fetch + filter + classify + alert — gated by the user's schedule; held alerts and the France Travail check run first, even while paused |
| `0 * * * *` | digest             | Recap of the NEW / ALERTED jobs stored since the last recap, to every active target; only on the digest hours |
| `0 * * * *` | stale-applications | Nudge for jobs in the Applied column for more than 14 days with no recruiter contact; only on the first digest hour of the day |
| `0 3 * * 0` | cleanup            | Delete DISMISSED jobs older than 30 days (never one with a pipeline stage, a screening or a practice answer on it), keeping each one's source and id for 180 days from when it was found so the tick does not score it again (`dismissed_posting`, #474), screenings past `retainUntil`, finished run rows older than 90 days and AI ledger rows older than 400 days |
| `mm 4 * * 0` | discovery         | Re-probe the pending Greenhouse, Lever and Ashby CompanyCandidates |
| `mm 6 1 * *` | hn-hiring         | Pull latest HN Who-is-hiring + extract candidates |
| `* * * * *`  | pack               | Prepare the queued application packs one at a time and send one message for the finished ones (ADR 0063); a beat with nothing queued and no message owed writes no run row |

## Profiles

A `Profile` row encodes "what kind of role am I looking for" — a **search**.
Several run at once, up to 8 (ADR 0028): `Profile.active` is the switch, and
`AppSettings.activeProfileId` names the **primary**, the one that supplies
defaults everywhere and always runs. One classifier call scores each posting
against every running search and returns a verdict each; those land in
`JobScore` (jobId × profileId) while `Job.fitScore` keeps the best-of for
sorting. A posting is admitted when any search's base filter admits it, and
dismissed only when every search rejects it. Alerts are one per posting,
named for the winner and routed to that search's `notificationTargetId`.
"Save & re-classify" reruns the classifier across existing jobs. Each
`JobScore` keeps the facts its fit was computed from (`fitFacts`, ADR 0064):
the job page words them per search, and `dist/scripts/rescore-fit-once.js`
makes every fit again from them after a weight change or a search edit, with
no AI call and no status change.

Profile fields that drive matching:
- `stackRequired` — actual technologies (e.g. `php`, `laravel`, `javascript`, `go`)
- `roleTypes` — job categories (e.g. `full-stack`, `backend`). Title hint only — Claude is told a role-type alone is **not** a tech match.
- `stackNiceToHave` — boost
- `stackExclude` — drop on title hit (`junior`, `intern`, `wordpress`)
- `seniority`
- `countries` (ISO-2), `regions` (group codes — a group stays a group), `workplace`
  (arrangements accepted), `onsiteCities` — where the search hunts (ADR 0032);
  both lists empty = anywhere, empty `workplace` = any arrangement
- `residence` (ISO-2) and `relocation` (`no | yes | sponsorship`): where the
  candidate lives and whether they would move (ADR 0033); the classifier
  weighs them apart from `countries`, which is where the search hunts
- `minFitScore`, `minSalaryUsd`
- `priorityRules`: floors that lift the score of a job whose techs and
  region match (`src/priority-rules.ts`)
- `notes` — free-form prose appended to the Claude prompt
- `notificationTargetId` — optional: route alerts to one target, a Telegram
  bot + chat or a Discord webhook (else, or while that target is switched
  off, broadcast to every active target)
- `resumeId` — optional: the resume this search hunts with. A job page
  preselects it for comparisons and cover letters; unset falls back to
  skill-tag overlap (`src/resume/pick.ts:preselectResume`). `SET NULL` on
  resume delete — the search survives, the preselect goes back to guessing.

The editor shows the essentials (stack, role types, seniority, location);
excludes, notes, on-site cities, priority rules, the salary and fit
thresholds and the alert target sit in a collapsed "Advanced" block. It
opens itself when notes, on-site cities or priority rules are set; a
threshold or a target alone does not open it.

**Fill from a resume** (ADR 0015): the Job search tab can prefill
`stackRequired` (from `Resume.primarySkills`), `stackNiceToHave` (remaining
scanned skills), `roleTypes` and `seniority` from any scanned resume —
rendered as an unsaved draft in the editor; nothing persists until Save.
Resumes scanned before `primarySkills` existed are re-scanned on demand.
Filling also proposes that resume as the search's `resumeId`, in the same
unsaved draft.

**Create a search from a resume**: `/resumes/:id` renders the profile a
click would create (name from the resume's headline, primary stack →
required, remaining skills → nice-to-have, plus role types and seniority)
and saves it on one press, linked to that resume. The wizard's step 3
offers the same for a second resume once the first search exists. New
profiles are **born inactive** — creating a search never switches the one
the pipeline is scoring against; activation stays a deliberate press on
`/settings` → Job search.

## Toggles

All gating is in `AppSettings` (singleton row). Each toggle has a guard
clause at the start of the affected job/handler. The toggles live on
`/settings`, except `hnParserEnabled` and `discoveryEnabled`, which sit on
`/discovery`.

| Field                            | Default  | Effect when off                              |
| -------------------------------- | -------- | -------------------------------------------- |
| `telegramEnabled`                | false (+true after .env bootstrap) | "Alerts": nothing goes to any target, Telegram or Discord. A match found meanwhile is held on `Job.alertHeldAt` and a changed careers page waits on `Company.pendingContentHash`; both arrive in one message per chat once Alerts are back on (a long wait lists the best `HELD_LIST_MAX`, 20, and counts the rest). The recap and the stale nudge are skipped (`alerts-off` on /runs). With no active chat nothing is held: matches stay New. A target's own test message still sends: the one on add and its Test button |
| `classifierMode`                 | `single` | `two_stage` adds a short prefilter call on the same classifier model |
| `applicationTrackingEnabled`     | true     | Hides the per-job tracking card, skips the funnel seed on APPLIED and the stale nudge |
| `staleApplicationsDigestEnabled` | true     | Daily nudge job exits early                  |
| `sourceHealthAlerts`             | true     | The recap carries no line about quiet sources |
| `hnParserEnabled`                | false    | The HN thread is not read: the monthly pull and Run now skip, and the hourly walk leaves the HN_HIRING row out (`settings.ts:pausedFamilies`). Unticking HN on Settings → Sources does the same (on `/discovery`) |
| `discoveryEnabled`               | false    | No CompanyCandidates from HN comments or from fetched jobs, and the weekly probe skips (on `/discovery`) |
| `fetchingEnabled`                | false    | Master pause: hourly fetch + monthly HN pull exit early (`fetching-paused`); the fetch tick still delivers held alerts and runs the France Travail check; digest/cleanup/discovery/dashboard unaffected. Deployments start PAUSED — enable via `/settings` → "Job fetching" |
| `disabledSources` (String[])     | `[]`     | Skip whole AtsType families in runAllFetchers (and the monthly HN pull, for HN_HIRING); a switched-off family is never called quiet |
| `employerMode`                   | false    | Employer mode (ADR 0049): the Screening menu item and every `/screen` route exist only while on; the worker never reads it |
| `screeningRetentionDays`         | 90       | How long a screening keeps its applicant files and verdicts before the weekly cleanup deletes it (ADR 0048) |
| `reapplyDays`                    | null     | Off. 30 / 60 / 90 / 180: a new posting at a company with a job marked Applied inside that many days is turned away before any AI (a watched company on "every posting" excepted). Settings → Applications → Avoid duplicate applications (ADR 0056) |
| `updateCheck`                    | false    | Off: ApplyPack never asks anyone about itself. On: one request a week (the cleanup job, and once when turned on) to GitHub's latest-release API; the sidebar says "vX.Y.Z is out" and Settings → General → Updates gives the commands. It never updates anything |
| `linkList`                       | false    | Off: no list of known phishing sites is downloaded and nothing is requested. On: one conditional request a week (the cleanup job, and once when turned on) for a public host list, checked on this machine; a posting's link to a listed host is blocked like any other deceiving link. Settings → General → Link protection (ADR 0069) |
| `openAiBaseUrl`                  | NULL     | The OpenAI-compatible engine's server, set on its card (Settings → AI & costs → Server address) or by the wizard's **Use it** on a model found on this computer; NULL = `OPENAI_BASE_URL`. A server on this machine or the user's network takes no key and is billed as local |
| `localAiUrl`                     | NULL     | The local engine's Ollama root (Settings → AI & costs → Local model → Ollama address, or the wizard's **Use it** on Ollama); NULL = `OLLAMA_URL`. Local addresses only (ADR 0057) |
| `localContextTokens`             | NULL     | The context window the local engine asks for on every call: 8k / 16k / 32k / 64k tokens; NULL = 16 384. A prompt estimated larger than it is refused before it is sent, and the next engine takes the call |
| `pack`                           | NULL     | Application packs (ADR 0063), one JSON value read by `pack/settings.ts`: `enabled` (false), `minFit` (90), `dailyLimit` (5; 0 = none), `maxAgeDays` (7), `coverLetter` (never / asked / always) and the tailoring `policy`. NULL = off with those defaults, and a stored field that cannot be read falls back to its own. The form does not: a value it does not offer is refused with its field named and nothing is stored, the switch included (`packSettingsFromForm`, #383). Settings → Automation → Application packs |
| `aiBudgetCents`                  | NULL     | A monthly ceiling on billed AI money: one line to the alert chats at 80 % and at 100 %, once each per UTC month (`aiBudgetAlerted` holds the last one sent). NULL = no budget. Nothing is ever stopped (ADR 0055) |
| `locale`                         | NULL     | The interface's language (ADR 0061). NULL = never chosen: English, and a browser that prefers an offered language sees one line proposing it. Set from the globe at the bottom of the menu, the wizard's first step or Settings → General → Language; finishing setup stores the language the wizard was read in. The worker's messages do not follow it yet: they are English until stage 4 of ADR 0061. Prompts and what a model writes never do |

## Application tracking

`Job.pipelineStage` is the funnel state, orthogonal to `Job.status`
(`status=APPLIED` + `pipelineStage='ghosted'` is a valid pair). Columns are
configured on `/settings` → Applications: **Applied** and **Rejected/Ghosted** are
fixed, everything between them is user-named and reorderable, and keys never
change once created (ADR 0025). Every stage move writes a `JobStageEvent`
ledger row in the same transaction (ADR 0024).

**Which resume it went out with.** "Mark applied" on `/jobs/:id` carries a
resume select — preselected from the comparison on screen, else from the
search that scored the posting best — and writes `Job.appliedResumeId`,
`appliedResumeVersion` and `appliedResumeText`. The text snapshot is not
redundant: "Upload a new version" replaces the bytes of the same `Resume`
row, so an id alone would name v3 and hand back v5's words (the pattern
`ResumeMatch.resumeText` already uses). The job page and the stale digest
then say "applied with Senior Backend v3"
(`src/jobs/applied-with.ts`, pure). Deleting the resume sets the FK NULL and
leaves the snapshot; rows applied before the feature stay NULL and render as
they always did.

**The board as a file.** `/applications` → CSV or Markdown
(`web/applications-export.ts`, pure): every job holding a stage, in column
order, with its company, applied date, the day it entered its column, fit,
the resume it went out with, the recruiter, the notes and the link. Dates
are days in the dashboard's time zone, and a cell that would run as a
spreadsheet formula is written as text (`csv.ts`).

## Discovery

When `discoveryEnabled=true`, the monthly HN parser scans each comment for
ATS URLs, and every fetch tick scans each fetched job's URL and description
the same way (`extractAtsToken` in `src/text-utils.ts` knows the twelve
per-company vendors: greenhouse, lever, ashby, workable, smartrecruiters,
recruitee, breezy, bamboohr, pinpoint, rippling, personio, teamtailor). Only
the first 20 URLs of each text are read, and only a new pair becomes a
PENDING `CompanyCandidate` row: a hit on a tracked company or on a known
candidate is left alone. The user reviews on `/discovery` and clicks
**Promote** → adds to `Company` with `active=true`. A weekly probe job
re-probes the pending Greenhouse, Lever and Ashby candidates (the other
vendors' candidates are left as they are), updates `jobsSeen`, and marks a
slug that answers 4xx as DEAD.

## Cross-source dedup (F3)

Dedup is per `(companyId, externalId)`, which cannot see the same posting
arriving through two sources. `src/fingerprint.ts` adds a 64-bit SimHash over
the description (3-token shingles, markup/entities/URLs stripped first).

A new job is compared against the last 90 days **at other companies only**, at
Hamming ≤ 7; a hit sets `Job.crossListedOfJobId` and shows as "Also listed
elsewhere — apply through one channel only" on `/jobs/:id` (both directions)
and as a line in the alert, Telegram or Discord. **Annotation only** — nothing is merged,
hidden or skipped, so a wrong link costs a confusing note and nothing else.

Bodies under 400 normalized characters get no fingerprint and never match:
truncated aggregator teasers (Jobicy, LaraJobs, Rippling) carry only a company
blurb, so two different roles at one company would otherwise look identical.
Same-company matches are deliberately left alone — a quarter of them are
genuinely different roles sharing boilerplate (ADR 0018); reposts are F11.

Existing rows are fingerprinted by
`node dist/scripts/backfill-fingerprints.js` (`--dry-run` first); re-running
it links nothing new.

## Company starter packs (F14)

`/companies` → **Add sources** → **Add a starter pack**: curated segments
(PHP, Laravel & CMS platforms; JavaScript infrastructure & dev tools; JS/TS
product & headless CMS; remote-first, worldwide; UA-friendly remote; US
product companies; European product companies) held in
`src/starter-packs/catalog.json`. Each entry
pins an `(atsType, atsToken)` that was resolved *and* identity-checked
against the live vendor API — a probe hit alone proves a board exists, not
whose it is (ADR 0017).

Picking segments re-probes every board now and shows a preview split into
new / already tracked / **no open jobs right now** (the pinned board answered
with nothing posted: listed, not added) / **unresolved** (listed with a
reason read off the vendor's status — gone, refused, no answer — never
dropped). `node dist/scripts/packs-check-once.js` asks every pinned board once
and exits 1 when one is gone or refused, so the catalog can be re-checked
between releases.
Confirming inserts the boards **inactive**, then an "Enable all" button
activates them. A board only counts as resolved at ≥ 1 open job, and the
resolve chain falls back through all twelve per-company vendors
(greenhouse → ashby → lever → workable → smartrecruiters → recruitee →
breezy → bamboohr → pinpoint → rippling → personio → teamtailor) if the
pinned board has moved.
Re-importing a pack adds nothing.

## Company watchlist (§17 stage A, ADR 0036)

`/companies` → **Add sources** → **Watch specific companies**: paste career-page or board URLs,
one per line (optionally `Name — URL`). Each one is resolved by a ladder that
reads only what a site publishes for machines — the ATS behind the page
(confirmed against the vendor's API), then an RSS/Atom feed whose own path
names jobs and which carries entries. Nothing else: **no headless browser**,
ever. `robots.txt` is read first by `src/robots.ts` (RFC 9309, plus ADR 0005's
rule that an AI-agent ban binds us), and at most five requests go to the site,
only at add time.

A watched company is a `Company` row with four columns — `watched`,
`checkEvery` (`hour | day | week`), `nextCheckAt`, `alertPolicy`
(`matches | all`) — and no cron of its own: the hourly tick selects the
active rows whose `nextCheckAt` is NULL or no later than
`interval.ts:dueCutoff` (the tick's start plus five minutes of slack, so a
row stamped one interval after the last tick started is due at the next
one), and stamps `nextCheckAt` after every attempt, failures included. A
manual "Fetch now" asks every row, due or not. That means watched
companies **follow the user's search schedule** (§16) and are not checked
during hours the search sleeps.

"Check now" on a watched row reads that company at once, on the Fetch now
progress page, and says what it found ("Checked Acme: …"). While another
fetch runs, it makes the row due on the next tick instead (TASKS S23).

A board whose read is known to be whole also says what it took down
(TASKS S13, ADR 0019 addendum). After an `ok` read of such a list, a stored
row the list no longer carries becomes `liveness = expired`
(`api_delisted`), and the job page and the list call it *Closed*. A row that
returns is marked back.

`alertPolicy = 'all'` bypasses the base filter and the fit threshold: the
posting is still classified, so it carries a score, but the alert reads
`★ New posting` rather than claiming a match. `★` marks the company on
`/jobs`, on the job page and in the alert, and `★ Watched` under **Filters**
narrows the list to them.

When a page publishes no board and no feed but does publish prose, the last
rung takes it: **the change watch**. It hashes `stripHtml(page)` with
whitespace collapsed — and nothing else, because on the sampled pages the only
digits in the text were the counts that ARE the signal ("92 positions") — and
says *"this careers page changed, have a look"* at most once a day, with the
link. It never claims to know the jobs, produces no `Job` rows and costs no
AI; `/companies` says *Page changes* and *watching* rather than a count. The
hash advances only once the notice is actually sent: a change seen outside
the alert hours, while Alerts are off, or refused by every chat waits on the
row (`pendingContentHash`, *notice waiting* on `/companies`) and goes out from
the top of the first tick that may send it.

A careers URL that now redirects to the site's front page (its root or a
language's root, `www.monobank.ua/vacancies` → `monobank.ua/`) is refused
rather than watched: a home page changes with every banner, and its text is
no careers page (`resolve.ts:redirectedHome`, #639). A board the front page
links still resolves.

A page with **almost no text** and nothing machine-readable is a loading
shell: it draws its jobs in the browser, and hashing it would report the
shell. Such a page resolves to *Needs a browser* and goes on the watchlist
as `BROWSER_PAGE`, unchecked and never active. Under **Pages drawn in the
browser** on `/companies` the user pastes the page's text as they see it.
`watchlist/paste.ts` keeps its lines, says what is new against the last
paste, and marks the lines a running search would take by its title words.
No AI is involved and nothing becomes a `Job`. The Overview's watched row
(Recent activity) counts these as *to paste by hand* (TASKS N8, ADR 0036 addendum
2026-09-28).

Measured on twenty JavaScript-heavy companies and sixteen European ones
(2026-09-04, [docs/company-watchlist.md](./docs/company-watchlist.md)): 7
resolved to a board, 0 to a feed, and the rest to a change watch or an honest
refusal. The sitemap + JSON-LD rung the plan called stage B was measured and
**not built** — across 41 career pages, none publishes `JobPosting`.

## Muted companies and the re-apply window (ADR 0056)

- **Who hires.** An aggregator's fetcher hands over the employer its feed
  names (`NormalizedJob.employer`, null when the feed does not say). A vendor
  board, a feed and a pasted posting are the employer themselves. `Job.employer`
  keeps the name, `Job.employerKey` the key of whoever hires
  (`employer.ts:employerKey`: accents, case, punctuation and trailing legal
  forms folded, never fuzzy). Rows stored before 2.23.0 get their keys once,
  at the next worker boot.
- **Mute.** `company_mute` (key, name, optional reason, date). From the job
  page's rail, or by name on `/companies` → Muted companies. The tick turns
  a muted company's postings away before any AI, from every source.
  `/jobs` hides the stored ones behind a line that says how many; Filters →
  Show → Muted companies brings them back. Nothing changes status, and
  Unmute undoes both.
- **Avoid duplicate applications** (the re-apply window). `reapplyDays`: off by default, or 30 / 60 / 90 / 180
  days. Read once per tick from the jobs marked Applied.
- **Names on pages and in prompts.** Everything that names a posting's
  company reads `employer ?? company.name`: the list ("Acme · via
  Remotive"), the alerts, the classifier, the verifier, the letter.

## Resumes (Phase 8.1)

`Resume` rows hold an uploaded file (`original` bytes, `.pdf` / `.docx` /
`.md` / `.txt`) and its plain-text extraction (`text`). On upload the web
process runs one AI call on a progress page (the engine's resume model: the
slot on `/settings` → AI & costs, else `ai-engine.ts:defaultModelFor`) that
fills headline, seniority, years, skill tags, the primary stack, role types,
industries and job-agnostic `issues`. The first upload becomes the default.

`ResumeMatch` is one comparison of a resume against a job, triggered from
`/jobs/:id` → "Resume match" → Compare. The dropdown preselects a resume in
two steps: the job page (`src/web/routes/jobs.tsx`) takes the resume linked
to the search that scored the posting best, else the one linked to the
primary, and `src/resume/pick.ts:preselectResume` keeps that link unless the
resume is gone or hidden, and otherwise picks the one with the most
skill-tag overlap. Stored per run: `matchScore`, `summary`, `strengths`,
`redFlags`, `keywords` (`present | add | ask_user | cannot_claim`, where,
note) and `actions` (section, where, what, why, priority). The comparison itself changes nothing in the resume: the report
is the to-do list, and the edits happen in the targeted view below. See
ADR 0008.

Before any resume is judged, the posting is read on its own (ADR 0044). One
call with no resume in the prompt returns what the posting IS — the
discipline, the seniority band, the minimum years, the industry, the product
and its audience, who reads the resume first and what that reader scans for
in six seconds — together with the keyword frame, the either/or requirement
groups and the gates. It is stored in `posting_brief` against a hash of the
title and description, so editing a resume and comparing again reuses the
reading instead of paying for it; the progress page shows it as its own step
and says when it was reused. **Rebuild keywords** reads the posting again: the
new brief replaces the stored one, whichever engine wrote that (#410). The
comparison copies the frame and judges only what the resume shows; the
suggestions aim at the screening block. A missing
brief costs context, never the comparison: both callers fall back to deriving
the frame themselves.

An either/or list in the posting — "React, Next.js, or Vue.js", "PHP,
Python, or Node.js", "WordPress, Drupal, Shopify" — is ONE requirement, and
`score.ts:foldGroups` counts it once at the best member's credit. Before this
each alternative cost a separate must-weight, so a resume that met the
requirement outright was charged for the options it did not have.

A comparison has two shapes in the code (ADR 0029). The quick check is one
call that returns the keywords, alignment grades, hard-requirement gates
and red flags — everything the score is computed from — and no edit
suggestions. The full report runs the same rules plus the suggestions.
Every **Compare** button in the dashboard asks for the full report. The
quick check still runs in two places: **Save a copy for this job** on the
Tailor page re-scores the saved text as a quick check (`POST /resumes/:id/draft` passes
no mode, and `fast` is the default), and the bench can run either shape. A
row stored in that mode offers **Get suggestions**, which adds the
suggestions in a second call that reuses the stored verdicts and leaves the
score untouched; Rebuild keywords re-runs such a row as a quick check. The
mode is recorded in the `breakdown` JSON next to the prompt version, so a
re-run of unchanged text is still free and a full request over a stored
quick check pays only for the suggestions.

The targeted view (`/jobs/:id/target`, ADR 0010) shows one match as two
panes: the posting with every keyword highlighted, and the resume text in an
editor. `src/web/public/target.mjs` scores keyword coverage in the browser
on every edit: a term weighs what the posting demands of it (must 3,
preferred 2, nice 1, context 0; a row from before requirement levels falls
back to its priority, P1 = 3, P2 = 2, P3/P4 = 1), and every weighted term
earns its weight once the text spells it, whatever status the last analysis
gave it (ADR 0045). The number under the editor is the live estimate of
`src/web/public/score.mjs`, the mirror of `src/resume/score.ts`. Its
alignment points and the half credit of a deleted keyword stay as the last
analysis judged the text it read, so once less than 60 % of that text's
words are left (`src/web/public/kept-words.mjs`) the ring shows no number,
and the sticky bar points at **Analyse my resume again**. Both panes'
highlights come from the match's `keywords`
(with `aliases`), `actions` and `removals` (with verbatim `quote`s).
The page has one AI action, **Analyse my resume again**: it posts the edited text
(`draftText`) and runs the full report on it — same rules, same suggestions,
same progress page as any other comparison — writing a `ResumeMatch` with
`draft = true`. **Compare this file** does the same for a freshly uploaded
file, and neither touches the resume row: `resumeText` snapshots the judged
text on every match, so an older run still shows the resume it actually
judged. Older runs stay listed; the one save, **Save a copy for this job**, is
offered only for a resume of the user's own.

Each suggestion is a card showing **Now** (the resume's own words) and
**Proposed** (read by `resume/change-sheet.ts:proposalOf`: the action's own
`replacement` since prompt v7, below; on an older row, the wording the model
quoted inside its `what` sentence), with **Copy** for that wording and
**Locate**, which outlines it in the editor and scrolls the editor only — the
page never moves. Removals show the text to cut rather than describing it.
The whole list travels as Markdown: **Copy all suggestions** is rendered
server-side, so it also works on `/jobs/:id`, and **Copy my changes** diffs the
analysed text against the editor in the browser (`public/line-diff.mjs`). This
manual path is complete on its own — nothing has to be applied for it to be
useful.

A card that quotes your text and proposes wording also offers **Apply** and
**Edit & apply**; a removal offers **Remove**; every one of them offers **Skip**
and, once acted on, **Undo**. The operations are `public/text-edits.mjs`, pure
and unit-tested: they never throw, they refuse rather than write a wrong edit
(the line carrying your email or phone is never cut), and each returns the span
it changed so the editor can outline it. What a card did is kept in
`target-edits:<matchId>` as the *inverse* edit — the sentence to put back, not
a copy of the resume — so Undo is exact and survives a reload. Missing-keyword
chips carry **+ add** when the term is claimable and the resume has a skills
line shaped like a list. None of this writes to the database: the edits live in
the editor until "Save a copy for this job".

**Apply all** (ADR 0059) does every open card at once — the changes and
additions the gate let through, the removals while their box is ticked, the
claimable keywords — through the same operations, in page order
(`public/apply-all.mjs`). Each operation reports the exact change it made, and
the page keeps it with a little of the text either side, so a card can still
be undone on its own after others moved it; **Undo all** walks them back.

The resume card opens on **Document**: the draft drawn as the file it would be
(`POST /resumes/:id/document`, `resume/draft-document.ts`) — the user's own
`.docx` with the edits patched in, or the clean version below with a sentence
saying why — by docx-preview, vendored under `public/vendor/`
(`public/doc-pane.mjs`). Changed paragraphs are marked and a dashed guide shows
where a page would end. A paragraph clicked becomes editable, and the edit is
written back into the text by the paragraph's words; a line set in columns is
edited in **Plain text**, the editor as before. **Download .docx / .pdf** hand
over the document as it stands; the PDF of the user's own `.docx` is printed
from a frame at the file's own page size.

Since prompt v7 (ADR 0037) the model writes the wording into a field of its
own: `replacement` is the complete new text for the quoted span, and for an
addition `insert_after` is the resume line it follows, verbatim. Whether that
wording may be applied is decided in code at persist time by
`resume/replacement-gate.ts`, never by the model: `factCheck` against the
resume, the posting and the confirmed facts; a replacement may not introduce a
keyword marked `cannot_claim`; and a rewrite that loses a must-have or primary
keyword the quote carried is refused (a lost nice-to-have is a note). A refused
wording becomes an explicit `null` with the reason appended to `why` — the card
then shows the question, Copy and Edit & apply, but no Apply. Rows from earlier
prompts have no field at all and keep the quoted-span fallback.

Save writes the edits into the user's own `.docx` when the file allows it
(ADR 0038). `resume/docx-structure.ts` reads the file at view time — never
stored — and says beforehand what a Save can do: *editable in place* (a flow
document), *partly editable* (tables, text boxes, columns or header text: a
paragraph is patched, the rest is refused with a reason) or *text only*.
`resume/docx-patch.ts` maps the editor's line diff back to the paragraphs
that rendered each line, rewrites only the changed window of a line's runs,
removes deleted paragraphs, clones the paragraph above for an inserted line,
and passes four gates before the bytes leave (the analysed text matches the
file, the result reads back as the edit, no math / drawing / text-box /
hidden-run count moved, nothing skipped). **Save a copy for this job** is the only save the
page offers (ADR 0066): it keeps the tailored resume as that posting's copy —
`tailored_resume`, one per job, downloadable from the job's page and offered as
what the application went out with — and leaves the resume itself, its version
and its scan alone; **Make this my base resume** on the copy is the one press
that turns it into the resume's next version. A refused patch saves the clean
version, its flash saying why. There
is no row on `/resumes` per copy: one comparison per posting used to mint one
more row on Resumes, named after the company, and the page a user opens to
compare should not quietly fill their library. A refused patch, a PDF or a
plain-text resume saves the clean `.docx` the Document view showed (ADR 0059),
and the next save patches that file in place; a text version is left only when
the clean file would drop a line. The document
properties of a downloaded template (its author's name) are fixed on click
only, bytes only, current values shown.

A file a Save cannot write into gets **Clean version in your typeface**
(`/resumes/:id/render`, ADR 0039) — the way a PDF enters the loop at all, and
three of the four resumes in a live database are PDFs. A call of its own
(`resume/structure.ts:structureResume`) reads the resume into a JSON Resume
subset (`resume/json-resume.ts`) under one rule, copy never write. The page
starts it from its "Read the shape with AI" button
(`POST /resumes/:id/render/shape`), never on a visit.
`resume/structure-anchor.ts` drops at persist time every string that is not
a verbatim span of the resume text, and a reply the guard emptied is not
stored. `resume/structure-complete.ts` then holds the reading against the
whole text: one that left a role out, or more than a tenth of the lines under
the roles, is not stored either, and a stored one is checked again on every
visit. Until a reading is stored, `resume/structure-from-text.ts` reads the
text deterministically instead. `resume/style-infer.ts` takes the typography from
the file's own runs (not its style sheet, which on the corpus file says a
different font and size entirely) and from a PDF's embedded fonts. A PDF's
page says more (ADR 0059): `resume/pdf-geometry.ts` reads each character's
colour off pdf.js's operator list and the rules off its paths, and
`resume/pdf-layout.ts` turns them into the columns a line is set in, a skills
table's pairing and a look per kind of line, which the reader and both writers
follow. One plan
(`resume/render/sections.ts`) is drawn twice: `render/clean-docx.ts` names the
user's family and lets Word supply it, `render/clean-pdf.ts` embeds Liberation
Sans, whose letter widths are identical to Arial's, so the two files break
their lines in the same places. The page prefills every knob from the file,
previews the rendered `.docx` read back through the same reader an upload goes
through, and offers both downloads plus **Save as a new resume** — a `.docx`
the template check calls *editable in place*, so the patcher above works on it.
The label never says "AI-generated" and never claims the original design back.

The loop: edit the resume → "Upload a new version" on `/resumes/:id`
(`Resume.version` +1, re-scan) → Compare again. `ResumeMatch.resumeVersion`
records which version scored; the card shows the delta vs the previous run.
The model marks facts and `resume/score.ts` computes the number from them
(ADR 0012), so scores are comparable; the full report also returns
`removals`, what to cut so the resume reads cleaner.

From five compared postings on, `/resumes/:id` adds **Missing across
postings** (`resume/coverage.ts`, no AI): the keyword table of the latest
saved comparison of each posting (a draft is the editor's text and is left
out), read against the resume's text as it is now (ADR 0045) and the
confirmed facts as they are now, folded by term. A term counts once per
posting, a `context` row not at all, and a member of an "any of" group the
resume meets elsewhere not at all. It lists the ten terms missing from the
most postings (two at least), each with how many list it as a must and what
closes it: a word to write (`add`), a question to answer (`ask_user`), or a
gap (`cannot_claim`).

## Manual jobs + verification (Phase 8.2)

`/jobs/new` pastes a posting the fetchers never see. It is stored as a
normal `Job` under a per-employer `Company` with `atsType = MANUAL`
(`active = false`, so `runAllFetchers` skips it) and `status = SAVED`,
then classified against every running search without touching the status.

"Is this job real?" on `/jobs/:id` first runs the free liveness ladder
(ADR 0016): rung 1 asks the ATS vendor's public posting API (the five
tracked vendors), rung 2 fetches the posting page and classifies it with
strict rule order — every ambiguity resolves to `uncertain`, never
`expired`. A resolved verdict stops there ($0, seconds) and lands in
`Job.liveness` / `livenessCode` / `livenessCheckedAt`; the "Deep check"
button (or an `uncertain` ladder) runs the ghost-job checklist with web
search (`AiRequest.webTools`, ADR 0009) and stores a `JobVerification`:
`verdict` legit | suspicious | fake, `recommendation` apply | caution |
skip, confidence, evidence rows with URLs, red flags, company snapshot.
The snapshot feeds the cover letter (ADR 0021) and, since 1.68.0, the full
analysis and the suggestions as context — never evidence (ADR 0042). Since
1.69.0 the verdict also records the company's own listing for the role
(`postingUrl`), which "Refresh the description from it" reads: a diff, then
on confirmation the stored text is replaced, the original kept next to it
(`descriptionOriginal`, `descriptionRefreshedAt`), the posting re-classified
and the next comparison's keyword frame read afresh (ADR 0043).

## Imported rows (ADR 0062)

`/jobs/import` takes a file of jobs the user already has: a JSON array, an
object holding one list or its rows by key, one posting as an object of its
own (whatever lists it holds: its places, its skills), JSON Lines, CSV or
TSV, up to 5 MB and 2 000 rows. Nothing is requested from anywhere, and the file is
never stored: its rows wait in the web process's memory between the two
steps.

A file that cannot be read whole says so (since v2.55.23, #394). A file
that is not UTF-8 is read in the encoding of its language — Windows-1251
or Windows-1252, told apart by its letters — and the preview says the
encoding was assumed. A quote that never closes ends the reading at its
line: the rows above it are read and the preview names the line. JSON that
stops short is refused as cut off, never read as a table.

1. **Preview, no AI.** `datasets/map.ts:detectMapping` decides which column
   is the title, the link, the company, the text, the place, the date and
   the pay — from the names first, from the values where the names say
   nothing. The page shows each field with a sample and a select, the first
   three rows as they would be stored, and the counts: rows read, rows that
   are a job (the others by reason: no title, neither an id nor a link,
   marked closed, a repeat), rows the source already holds, and new rows the
   running searches' base filter admits. That last number is the AI calls an
   import would make, and the most matches it could bring: the page says
   they arrive as one message a chat, how many application packs the rows
   could get at most, and offers the **Alerts** choice — "No alerts" by
   default for more than 20 new rows (#402).
2. **Import.** The rows become jobs of an inactive `Company` with
   `atsType = IMPORT` (one per source name; the confirmed mapping is kept in
   `sourceConfig`) through `processNormalizedJobs`: filter, mute, dedupe,
   classify, persist — and one grouped alert when it ends instead of one a
   match (`groupAlerts`, then `deliverHeldAlerts` for that source; nothing
   at all with "No alerts"). It shares the fetch lock with the tick, is
   recorded as an `import` run, and stores the rows unscored while fetching
   is paused. A newer export into the same source adds only what is new.

Each row names its own employer (ADR 0056): the list reads "Acme · via
September export", and a mute acts on Acme. Columns about people are never
offered for mapping and never stored; a link is kept only when it is http(s).

**A folder a tool writes into** is the same rows without the upload
(`atsType = FOLDER`). Companies → Add sources → *A folder on this computer*
takes a typed path, **Check** shows what is in it and what the next check
would do (no AI, nothing stored), and **Add (off)** stores the path, an
optional name filter and the column mapping. Switched on, the hourly check
reads each new or changed `.json`, `.jsonl`, `.csv` or `.tsv` file once:

- a file is read again only when its size or time changes; one changed in
  the last ten seconds waits, and so does the last row of a table that has
  no line end, until the file has been still for two minutes; a copy of a
  file already read is set aside;
- **Read every file again** on the Files page puts the read files back to
  waiting: a row a search or a mute turned away the first time is judged as
  things stand now, and rows already stored are skipped;
- A check of a folder of rows reads up to 5 000 rows, 25 MB and 400 files
  (twenty files, for a folder of saved postings); 5 MB a file, three folders
  deep. A file it did not reach is listed as waiting. A file
  with more rows than a check has left waits ("5,000 of 12,000 rows read so
  far") and the next check reads on from there; a file that only grew is
  read from its old end, one written anew from its start;
- what became of each file is kept in `source_file`, written only after the
  check stored its jobs, and shown on the folder's **Files** page; a file
  that lost a part in reading (a quote never closed, characters that could
  not be read) is "Read in part" there with the reason, and the folder's
  row counts it;
- nothing in the folder is ever written, moved, renamed or deleted.

Which folders may be read: on a local install, one inside the home folder
(not a hidden one, not `Library` / `AppData`, not ApplyPack's own data
folder); on a server or in Docker, only one inside a root named in
`APPLYPACK_INBOX_ROOTS`.

**A folder the user saves postings into** is the same source holding one
posting a file (`sourceConfig.holds = 'postings'`, ADR 0062 addendum
2026-10-06): a saved page (`.html`, or one file as `.mhtml`), a PDF, a
`.docx`, text or Markdown. Safari's `.webarchive` is read too
(`datasets/webarchive.ts`: the page inside the archive, scripts and all);
one that cannot be read is set aside with the way to save the page
instead.
Check guesses which kind a folder holds and lets the user switch it.

- Code reads what it can first: a page's `JobPosting` block (title,
  company, place, date, description), its own address (canonical link,
  `og:url`, the browser's "saved from url" note), its main text without the
  application form and the navigation a board puts beside the posting. A model
  reads the title and the company only when the page does not state them —
  one small call, which is shown the page's own title too, none while
  fetching is paused (the file waits).
- A page the model takes for no job posting at all — a sign-in page, a
  cookie wall, a list of results — is still kept, as **Saved** and
  unscored: no search scores it, and its job and its line on the Files page
  say it may not be a posting. Re-classify scores it if it is one.
- Each file becomes one job of the folder, taken as a paste: no search's
  filter and no employer rule sets it aside, it is scored, and one that
  every search turns down is kept **Saved**. A match alerts like any other
  and says "From your folder: <folder> / <file>"; the folder's **Alerts**
  can be "No alerts", which keeps matches on Jobs only, with no application
  pack prepared for them on its own.
- The job page says which folder and file it came from (`Job.sourceFile`),
  and the folder's **Files** page links each file to its job.
- 2 MB a page or a text file, 5 MB a PDF or a `.docx`; under 200
  characters is a note, not a posting.
- With `npm start` the worker watches these folders and reads a saved file
  within a minute, outside the search hours too, never while paused. A
  server reads them on the hourly check.

## Cover letters (F8, ADR 0021)

"Cover letter" on `/jobs/:id` writes a short letter (120–180 words, capped
at 200 — the band of the user's real sent letter) from stored inputs only:
resume text, `CandidateFact` rows, the posting, plus — when they exist —
the latest `ResumeMatch` of the selected resume and the stored
verification's `companySnapshot`. Match and verification are optional
enrichers, not prerequisites (they cover ~1% of jobs). Tone select
(neutral | warm | direct) and four optional angle fields steer emphasis —
three per-story inputs plus standing "anything every letter should
mention" notes; all four are saved to `AppSettings.coverAngles` on every
generation and prefilled on every job page, so they are typed once. Angle
text is never treated as evidence. Letters are written for a non-technical
first reader (no acronym soup, at least as much about the company's need
as the candidate's past) and normalized to plain keyboard punctuation by
`toPlainPunctuation` before the gate — no em dashes, curly quotes, bullets
or emoji ever reach a stored letter. English only until a non-English
posting or resume exists.

The menu's **Cover letter** page (`/letter`) is the standalone entry point.
Two job sources: a searchable picker over the newest jobs that clear the
primary search's fit threshold, or one "new posting" box taking a URL
and/or pasted text (pasted text wins; a bare URL is fetched — ADR 0005
hosts and the private address space refused, bot checks fail honestly, and
an unreadable page returns the user to the form with the URL kept). Resume
by pick / upload / paste (scratch row, like /target).

**The default run is one model call.** The letter path never asks for a fit
score (a letter does not read one; "Re-classify" fills it in later), and the
resume match (+1 min) and company research (+2–4 min) are opt-in behind a
disclosure — measured end to end at ~26 s from submit to letter. Both
analyses are stored on the job, so a later letter reuses them for free.
Every slow stage — the page fetch included — is a visible run step, so the
form never hangs.

Letter writing has its own per-engine model slot on `/settings` → AI & costs;
an empty slot takes that engine's default for letters, not the resume slot
(`ai-engine.ts:defaultModelFor`: Opus 5 on the two Claude engines, or
`CLAUDE_MODEL_COVER` when set; Gemini 2.5 Pro on the Gemini CLI;
`OPENAI_MODEL` on the OpenAI-compatible engine; the CLI's own default on
Codex). Each letter row offers Regenerate (same resume + tone,
current saved angles and prompt) and "Save as PDF" / "Save as DOCX"
downloads built in-process (`zip-write` / `docx-write` / `pdf-write`, no new
dependencies); the edited text wins in exports. Edits autosave (debounced,
flushed on blur and on unload) and re-run the gate warn-only; the Save
button remains as the no-JS path.

Every draft passes the fact gate (`fact-check.ts`, ADR 0020) before it is
shown: `block` → one regeneration with the violations quoted → still
`block` → the run errors and nothing is persisted. Stored rows
(`CoverLetter`) carry the text, `keywordsUsed` / `gapsAcknowledged`, the
engine `model` (with the `· fallback` marker), `gateVerdict` and
`gateNotes`; the card lists all letters newest-first with copy and in-place
editing. Manual edits are re-checked warn-only — the gate polices the
model, not the user. The generation call is tool-free (`webTools` stays
exclusive to verification, ADR 0009).

## Employer mode (TASKS §19, ADR 0047–0052)

Off by default. `/settings` → Screening turns it on; the menu then has
"Screening". A `Screening` is one position (`jobId`, any Job — a pasted
posting becomes a MANUAL job as on `/target`; `postingText` is the
screening's own editable snapshot of the description, `postingUpdatedAt`
marks an edit) with a `rubric` (JSON, `screening/rubric.ts`, v2): a list
of criteria the person chooses (ADR 0050). Each has a kind (a skill, years,
level, industry, language, certification, impact, the overall read, one in
the person's own words …), a mode (a gate that buckets, stars that score,
or a note that only shows) and its stars. The draft is the posting brief
(ADR 0044), edited by the person; a save that changes it bumps
`rubricVersion`, and a v1 rubric converts on read.

`Applicant` rows belong to one screening and cascade with it: the file,
the extracted `text`, the `redactedText` the model reads (name, contacts,
links, date of birth, age, family, gender, citizenship, street and
graduation years removed — `screening/redact.ts`, cannot be switched off),
name / email / phone in columns shown to the person only, `parseStatus`
(ok / unreadable), `sameAsId` when the same person (email, phone, SimHash)
already has a document in the list — scored all the same, labelled — and
the person's `decision` and `scoreAdjustment` + `adjustmentNote` (±30, a
reason required; the table orders by the adjusted number, the computed one
stays visible). A byte-for-byte repeat of a file is never added. Intake
takes files, a zip, or a folder with its subfolders (the path stays on the
file name; other file types are left out), up to 300 applicants per
screening; scoring starts on upload and the run drains whoever is added
meanwhile. Ticked rows take one bulk action: a decision, score again, delete.

Scoring is one independent call per readable applicant without a verdict
under the current rubric version, `AI_CONCURRENCY` at a time, through `askForJson` with `buildScreenPrompt` (one answer per criterion:
a rung, a status, a level, an impact grade or the overall read, each with
a quote; years, sectors and company types from the dated roles); every
`ScreeningVerdict` is written as it arrives (`facts`, `breakdown` with one
row per criterion, `score`, `confidence`, `gateBucket`, model and prompt
version), so a restart resumes. `screening/anchor.ts` checks every quote
against the redacted text before `screening/score.ts` sums stars × answer
(ADR 0050). Beside the answers the reply carries up to three "stands out"
facts no criterion asked for, each kept only with its line, and the
career (`screening/trajectory.ts`: years, employers, average stay, in a
role now, sectors) is read off the dated roles on every view — both are
read, never scored. The table orders bucket → score →
confidence; CSV and Markdown export the same rows. Two to five ticked
rows open side by side (columns, one row per criterion with the quotes);
**Compare with AI** there is one call with the shortlist's redacted texts,
run twice with the order reversed, stored as a `ScreeningComparison` with
both anchored readings and shown with its disagreements marked — never
folded into a score (ADR 0051). Once three decisions with both an
interview and a declined exist, a calibration card reads them against the
order — concordant pairs, the person's top k, the surprises with the
criteria behind them, per-criterion gaps — and never re-weights
(ADR 0052); `npm run bench:screen` does the same over a ranked gold
folder, writing nothing. A screening is deleted
with its files on `retainUntil` (`screeningRetentionDays`, default 90) by
the cleanup cron, or at once from its page.

## Interface languages (ADR 0061)

The interface is written in English and translated from it; what a model
writes, resumes, letters, a posting's own words, logs and CSV values are not.

- **Catalogs.** One flat JSON file per language in `src/i18n/catalog/`;
  `en.json` is the source and its keys are the type `t()` accepts. Messages
  use a subset of ICU MessageFormat (arguments, `number`, `plural` with `#`,
  `select`, simple tags for inline elements), parsed and formatted by
  `src/i18n/message.ts` with nothing but `Intl`. `catalog.test.ts` fails a
  language that lacks a key or writes a plural in other forms than the
  language has.
- **The language of the moment** is in `AsyncLocalStorage`
  (`src/i18n/locale.ts`): set per request by the dashboard's middleware,
  English outside one. The worker reads the stored language per run
  (`run-locale.ts:inRunLocale`), so alerts, the recap and the reminders
  arrive in it. Dates, numbers, lists, weekday and country names come
  from `src/i18n/format.ts` in that language, in Latin digits.
- **Stages.** A language is `ready` or `beta` (both in the switcher; beta is
  machine-translated from `docs/translating.md` and says so), or `unfinished`
  (only under Settings → General → Language, while pages are still being
  moved to the catalog). Today: English and Ukrainian are ready; Spanish, French,
  German, Polish and Brazilian Portuguese are beta. No language is
  unfinished: every key is translated in each (`catalog.test.ts`).
- **It never changes by itself.** A stored choice wins. With none, a first
  run opens in the browser's language if it is offered, and finishing setup
  stores it; an install already set up stays English and shows one line in
  the browser's language, whose two answers both store a choice.
- **The meter.** The route smoke draws every page once more in a
  pseudo-language that brackets everything from the catalog, and fails on
  any English left outside the brackets.

## AI spend (ADR 0055)

Every attempt the engine chain makes — the failed ones too — is one
`ai_call` row: the engine, the model asked for and the one the vendor says
ran, the feature (a closed set: every call site's label), how it ended
(`ok · rate_limited · timeout · cut_off · refused · empty · error`), the
tokens by kind as the vendor reported them (a count it did not report is
NULL, never 0), web searches, the posting and resume it served where the
caller knows, and the money: ours from `src/ai-prices.ts` (a table of the
vendors' published rates with its date on every row it priced; a model it
does not know is "not priced") and the vendor's own figure beside it
(OpenRouter's `usage.cost`, the Claude Code CLI's `total_cost_usd` estimate).
No prompt and no reply is kept.

Whose money a call spends decides which total it joins, and the three are
never added: **billed** (the Anthropic API, an OpenAI-compatible server on
the internet, the Gemini CLI with a key), **covered by a plan** (Claude
Code, Codex, the Gemini CLI on a Google login — the figure is what the call
would cost on the API) and **local** (an OpenAI-compatible server on this
machine or network — free). The **AI usage** page (`/ai`, in the menu under
System) shows the three totals over the last 7 days, this month, last month
or this year (UTC days, as the vendors' dashboards); a table by the model
that answered — what it did, how many calls, the typical time (the middle
call and the slow tail), tokens and money; three sentences when they apply
(which feature takes most of one kind of money, which calls are not priced,
how many ended with no usage — a timed-out call may still be billed); who
answers each task now (ADR 0060); and **Worth a look**, hints read off the
ledger by `web/usage-hints.ts`: the task most of the bill went to while a
plan or a local model stands ready, billed calls that were a fallback, a
model that keeps failing or hitting its rate limit, scoring billed on a
model several times the price of the cheapest, a month's pace over the
budget. A hint never says a model is good enough for a task, offers a
model on this computer for scoring only — quoting that model's last engine
trial, or saying there is none yet — and never steers applicants'
resumes onto a personal plan. The monthly budget stays on
`/settings` → AI & costs. Each
engine card says which kind it spends; a billed engine standing ahead of
one a plan covers gets a warning with the move that fixes it. `/jobs/:id`
shows what the AI spent on that posting, and Compare, Verify and Generate
letter show what such a call usually costs here (the middle of the last
twenty that answered). `npm run spend:report` prints the ledger per UTC
day, engine and model for a comparison with the vendor's own report; the
vendor's admin key never enters ApplyPack.

**Engine trial (#412).** Under an enabled engine's tasks, **Try it on my
postings** reads up to 20 stored, scored postings again on that engine and
its classifier model — the same prompt the tick sends, one call each, no
retry, and no other engine standing in (`AiCallRequest.engine`). The
sample takes one posting from each fit band in turn (90+, 70–89, 40–69,
under 40), newest first inside a band; fewer than 5 scored postings and the
button waits. The report sets each search's verdict beside the one on
record, both judged by the search's threshold as it stands now: agreement,
false matches (kept here, turned away on record), missed matches, the mean
fit distance, the middle call's seconds, replies that were no score, and how
many of the scores on record are older than the search's last edit. It runs
on the progress page, writes no posting, and keeps one row per engine and
model in `engine_trial` (counts only); the card shows the last one, and the
AI usage hints quote it. Its calls are in the ledger as `engine-trial`, a
feature of no task, like the engine test. The cost line under the button is
free on a local model, else the middle of the recent scoring calls on that
engine and model times the sample.

**A task that does not fit the window (#411).** Under the same boxes, a
ticked task whose prompt the engine refused as too large for its context
window in the last 30 days (`too_large` in the ledger, written by the local
engine before it sends anything) gets one sentence: the task, the window
(the local engine's own size), how many times, and whether the engine
behind it answered — an `ok` fallback attempt at the same feature started
within seconds of the refusal — or the call failed
(`web/window-misfits.ts`, over `ai-ledger.ts:loadWindowRefusals`).

## Application packs (ADR 0063)

Off by default. With **Settings → Automation → Application packs** switched on,
a new posting the tick stores with a fit at or above the threshold (90),
published within the last N days (7), gets a pack — up to a daily number the
worker starts on its own (5; 0 = no limit, counted per UTC day). "Published"
is a date the source gave: a posting dated by the clock or by a file of rows
(`NormalizedJob.undated` — an imported row with no date, a board that
publishes none) is not prepared on its own, while one the person saved
themselves counts from the time they saved it (#379). The trigger
is asked only where a new match is inserted (`process-jobs.ts` →
`pack/trigger.ts`), so jobs already stored are never walked and a
re-classify queues nothing. Another source's copy of a stored posting
(`crossListedOfJobId`) gets no pack when a posting of that role already has
one, or when the first of them was stored before packs were switched on
(`AppSettings.pack.enabledAt`, `trigger.ts:copyPack`, #380); its pack tab
points at the one that has the pack, and a pack reuses a fresh company check
its copy has when both name the same hiring company. Any job can be prepared by hand on its
**Application pack** tab (`POST /jobs/:id/pack`), whatever the settings say.
A pack prepared again there is the person's from then on, whoever queued the
first one: it takes no slot of the day's number, no message announces it, and
switching packs off or dismissing the job does not take it out of the queue.

The dashboard only queues a row in `application_pack` (one per posting:
queued → running → ready | stopped | failed). The worker's `pack` beat
(`jobs/pack-job.ts`, every minute, one runner under an advisory lock)
prepares them one at a time through `pack/prepare.ts:preparePosting`:

| Step | What it does | Stops the pack when |
| --- | --- | --- |
| Still open | The liveness ladder (ADR 0016), no AI | the posting is known to be closed |
| Compare | The full comparison with the resume the best-scoring search hunts with (else the primary's); a stored one of the same text is reused | a requirement the posting gates on fails, or the ceiling is under 75 |
| Company | "Is it real?" with web search; a stored check from the last 14 days is reused | the verdict is fake, or the recommendation is skip. A check that fails is not a stop: the pack says the company was not checked |
| Tailor | The comparison's suggestions held to the policy (`pack/policy.ts`) and applied as Apply all applies them | — |
| Checks | Undoing every recorded change gives the original back; no change took out words its suggestion did not quote; no email or phone touched; the score did not fall | a failed check drops every edit: the resume goes out as it stood |
| Judge again | The tailored text compared once more — the honest "after" score, and the comparison the Tailor page opens | — |
| File | The person's own `.docx` with the edits written in, else the clean version and its PDF (ADR 0059) | — |
| Letter | Only when the setting asks: never · when the posting's text mentions one · always | — |

The policy is the person's: the sections an edit may touch (title line,
summary, skills, experience bullets), at most N experience bullets (2),
whether backed keywords are written onto skills lines, whether lines may be
removed (off). Always, whatever it says: only wording the fact gate let
through (ADR 0037), never a keyword nothing backs, never the posting's title
as a skill, never a rewrite that loses a number the line had.

A ready pack keeps its file as bytes and changes no resume. **I sent this
file — mark applied** marks the job applied, records the pack's text as the
applied resume and freezes the row; the file stays downloadable for as long
as the job does (`GET /jobs/:id/pack/resume.docx`, `.pdf`). Packs the worker
started on its own are announced in one message — ready ones, then the
postings not worth the evening — when the schedule lets a held message out;
the Overview lists the ones ready and not yet sent. Nothing is ever submitted
for the person.

## Interview preparation (ADR 0065)

The job page's **Interview** tab (`/jobs/:id?tab=interview`), for the posting
in hand. Nothing runs on a visit.

- **Your history** (`career_note`): notes about past work — a project, a
  situation, a decision — typed, or read from a .md / .txt / .docx / .pdf
  file, in any language. Kept once and read for every job. A note holds up
  to 40 000 characters; one preparation reads the notes changed most
  recently up to 120 000, and the tab says when some were left out.
  `POST /career/notes`, `/career/notes/:id`, `/career/notes/:id/delete`.
- **Prepare questions** (`POST /jobs/:id/interview`): pick the language the
  interview is held in and a resume (or none, with at least one note). One
  AI call (`interview-prep`, Resume analysis) reads the posting, the notes,
  the resume, the confirmed skills and the last verification's company
  snapshot, and returns 12–16 likely questions, each with why it is likely,
  2–5 talking points, the notes it rests on, and what to recall when the
  history lacks an answer. No web search.
- **Checked in code:** a named source must be a note's title or the resume;
  a figure in an answer that the person's material does not state is marked
  "check before you say it".
- **Stored** as one `interview_prep` row per job; preparing again replaces
  it. When the posting or the history changes after it was written, the tab
  says so.

### Practice answers (ADR 0070)

Under each prepared question: **Answer this question** opens a text box.

- **Check my answer** (`POST /jobs/:id/interview/answers`): the answer (12 000
  characters at most; under 25 words it is kept and not marked) is stored as an attempt
  (`practice_answer`) and one AI call (`practice-review`, Resume analysis)
  marks it. The call reads the question with its prepared points, the notes
  those points name and the answer. The tab stays where it is and asks
  `GET /jobs/:id/interview/answers/state` until the check is done; without
  a script it reloads itself.
- **The marks**: four parts for the kind of question, each Missing, Partial,
  Solid or Strong with the words of the answer it rests on; one thing to
  change; one thing that worked; the prepared points left out; on a
  technical question the claims stated, each Right, Wrong or "Check this
  yourself".
- **Checked in code:** a level with no quote found in the answer reads "Not
  shown"; "Wrong" needs a prepared point it contradicts; a figure that is
  in none of the person's material, the question or the posting is marked.
- **Try again** keeps the earlier attempt and says, part by part, what
  changed. **Delete this attempt**
  (`POST /jobs/:id/interview/answers/:answerId/delete`) removes one.
- The same words sent twice are one attempt, and an answer no check has
  marked is replaced by the next one. When no engine answers, the answer is
  kept and the tab says so. Attempts at questions a later
  preparation dropped are listed at the foot of the card.

### Spoken answers (ADR 0071)

Shown above the answer box when the interview language is English or
Ukrainian (ADR 0076) and the browser can run the speech model (WebGPU with `shader-f16`, a microphone);
elsewhere one line says why not.

- **Answer out loud** the first time offers **Download · 595 MB** or **Type
  my answers instead**. `POST /practice/speech/install` starts the download,
  `GET /practice/speech/state` follows it, `POST /practice/speech/cancel`
  stops it (finished files are kept, so the next press goes on from there).
- **Listening**: a clock and a level meter; the words appear in the answer
  box about every fifteen seconds. **Done** ends it, **Start over** begins
  again, **Cancel** gives back what was typed. Four minutes at most.
- The person mends the text and presses **Check my answer**. The attempt
  keeps what was heard (`practice_answer.heard`) and when the voice was
  there (`speech`: spans in milliseconds); the sound is not kept. Under the
  attempt: its length, words a minute, longest pause.
- The model's files: `speech/` in the data folder, or
  `APPLYPACK_SPEECH_DIR`. Settings → General → **Speech model** removes them
  (the row is there only when there is something to remove).

### Practice rounds (ADR 0072)

The card **Practise with an interviewer** stands on the Interview tab: above
the preparation once there is one, under it before that.

- **Start practising** (`POST /jobs/:id/practice`, `round`, `language` +
  `minutes`) stores a `practice_session` with its questions and opens
  `/practice/:sid`. No AI call. English or Ukrainian (ADR 0076), set to the
  language the questions were prepared in.
- **Start and answer out loud** (a browser that can run the speech model) or
  **Start and type my answers**. Each answer goes to `POST
  /practice/:sid/turns` with its place (`topic`, `turn`); the reply is the
  next line, the question on the page and that place. A repeated send is
  stored once.
- An answer with at least 25 words is checked when its question is over
  (`practice-review`, ADR 0070). `topic` past the last question, the time run
  out at a question's end, or **End the round** ends it; a round with no
  answer is deleted.
- **Had the real interview? Write down what they asked** (`POST
  /jobs/:id/real-questions`, ADR 0077) keeps questions, one a line, in
  `real_question`. The next round of that kind for the job asks them first;
  ones on past work and technical ones come up for other jobs too. The daily
  recap says once that an interview is ahead with nothing practised, to a
  person who has practised before.
- The same address is then the report: what to work on (up to three, when
  more than one answer was marked), then each question, what was said, its
  follow-ups, its marks, and **This is not what I said**, which mends the
  words and checks them again. **Check them** appears when answers have no
  marks. **Delete this round** removes it with its answers.

**The interviewer's voice** (ADR 0073) is a list on the round's start page,
shown to a browser that can hear: this computer's, a natural one (Ollama's
`phonon`; Apple silicon, Ollama 0.40.9 or later), the browser's online one.

- `POST /practice/voice` keeps the choice and the speed in
  `AppSettings.practice`; `POST /practice/voice/install`, `/cancel` and
  `/remove` work on the natural voice through the person's Ollama;
  `GET /practice/voice/state` says where it stands.
- `GET /practice/:sid/voice` is the line the round stands at, as WAV, or 404
  when the voice did not answer; the page then uses the computer's.

**The Practice page** (`/practice`, ADR 0074) starts a round for one of forty
jobs, lists the latest twenty rounds, and holds **Download everything**
(`GET /practice/export.md`) and **Delete everything** (`POST
/practice/delete`: every round and every practice answer).

**What the answers show** (ADR 0075) is counted from the stored marks on every
visit: the parts that were weak in at least half of the latest ten answers,
named from three answers on, and a `warmup` round of three common questions on
what is due. Under a checked answer the person can save the story as a history
note, or say what the marks got wrong (`practice_answer.objection`), which has
it checked again.

## Link safety (ADR 0068, 0069)

A link from outside (a feed's apply link, a verifier's finding, a careers
page, an imported row) is drawn as a link only when `web/format.ts:safeHref`
lets it through: http(s), and `link-safety.ts:linkDanger` finds nothing. The
rules are true by definition, with no request to anyone:

| Reason        | What it catches |
| ------------- | --------------- |
| `credentials` | a user name or password inside the address |
| `ipHost`      | a bare IP address where a site's name belongs |
| `mixedScript` | Latin mixed with Cyrillic or Greek look-alike letters in one label |
| `lookalike`   | a known site's domain used as a prefix of someone else's (`greenhouse.io.jobs-apply.example`); a country code after it (`google.com.ua`) is fine |
| `executable`  | an address that ends in a program file (`.exe`, `.msi`, `.apk`, `.dmg` …) |
| `listed`      | a host on the optional list of known phishing sites (below) |

The address is still stored as it arrived (`httpHref`), so nothing is lost
and a rule that turns out wrong hides nothing for good. A blocked link is
never a link: the job page shows a notice with the reason, the source it came
from and the address as text; Telegram and Discord messages carry the name
without a link; the posting takes the `apply-url-dangerous` flag; and
`/companies` lists the sources that sent such links.

The list is opt-in (`AppSettings.linkList`, off by default): the
phishing-filter host list (CC BY-SA 4.0), fetched once a week by the cleanup
job with a conditional request and kept in `link_list`. A host matches whole,
with or without `www.`, never by the domain above it. No address a person
looks at ever leaves the machine.

## What's new (v2.73.0)

`/whats-new` shows the last ten releases from the `CHANGELOG.md` the install
shipped with (the checkout, or the copy in the image), so the page asks nobody.
The version line at the bottom of the menu is its link and carries a mark
while the running release is newer than `AppSettings.seenVersion`; opening the
page stores the version. An install still in its first-run setup sees no mark.

## Hard out-of-scope (Phase 7+)

- Multi-user / per-user views (auth, sessions). Single-deployment-per-friend stays the answer — employer mode included: one HR person or hiring manager per install.
- Jooble / The Muse aggregators (free tiers exist, not added; Adzuna is a
  source since stage 3e, ADR 0034)
- Built In, Wellfound, YC WAAS — fragile or behind anti-bot
- Workday — see exclusions above
- Embedding-based duplicate detection across sources
- Web push / native mobile notifications

## Tech stack (locked)

- TypeScript strict, Node 24 (runtime image; >=22 locally), pino, zod, native fetch with `fetchWithRetry` + `AbortController`
- Prisma 6 + Postgres 16 (real migrations from `phase-3.0` baseline onward)
- node-cron for scheduling, no Redis / BullMQ
- Hono 5 for the dashboard, JSX SSR with `hono/jsx`, Tailwind over semantic CSS-variable tokens, built by `npm run css` and committed (`src/web/public/tailwind.css`), so the runtime has no build step and no page loads a CDN (light SaaS theme, see DESIGN.md)
- `src/ai-provider.ts` seam, seven engines: `anthropic_api` (SDK, per-token), `claude_code` (headless CLI, subscription), `gemini_cli` (headless CLI, Google account), `agy_cli` (headless CLI, Google Antigravity account), `openai_api` (fetch → any /chat/completions endpoint: the server on its card, else OPENAI_BASE_URL; a local one needs no key), `codex_cli` (headless CLI, ChatGPT subscription), `local_api` (Ollama's own `/api/chat` on this machine: the context window per call, JSON mode, one call at a time, a prompt too large for the window refused before it is sent, thinking switched off on a model whose `/api/show` lists it — ADR 0057). `/settings` → "AI engine" stores an ordered chain + per-engine classifier/resume/cover models (AppSettings.aiEngine JSON, ADR 0013/0014) and, for the four key-bearing engines, the API key itself (AppSettings.aiKeys, ADR 0027 — DB first, `.env` as fallback, never rendered in full); each engine takes every task until its card unticks some (`aiEngine.tasks`, six tasks in `ai-tasks.ts`, ADR 0060) — but the wizard's **Use it** gives a model on this computer scoring postings alone, and a call fails over down the engines that take its task automatically; an empty model slot takes `ai-engine.ts:defaultModelFor` (on the two Claude engines: `CLAUDE_MODEL`, Haiku 4.5, for the classifier; Sonnet 5 for resume calls on the Claude CLI, Haiku 4.5 on the API; Opus 5 for the letter. Gemini 2.5 Flash for the classifier and 2.5 Pro for the rest on the Gemini CLI; `OPENAI_MODEL` on the OpenAI-compatible engine; the CLI's own default on Codex); `AI_CONCURRENCY` jobs classified at once (default 3)
- node:test runner (`npm test`), no jest

## Project layout

See [ARCHITECTURE.md](./ARCHITECTURE.md) for the data flow and file map.
See [docs/adr/](./docs/adr/) for the "why" behind non-trivial choices.
