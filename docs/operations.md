# Running ApplyPack: the pages, your data, the schedule, your own Postgres, hosting

> Notes for an install that already works. Installing is
> [install.md](./install.md); the AI engines are [ai-engines.md](./ai-engines.md).

## The pages

| Page | URL | What it's for |
| --- | --- | --- |
| First run | `/welcome` | The five setup steps; `/` redirects here until you finish or skip |
| Overview | `/` | Four status cards with their last fortnight (each opens its jobs), the matches chart (7–180 days, by technology) with the search funnel under it, recent alerts, pipeline health, recent activity, jobs by stack, pause/resume, Fetch now |
| Jobs | `/jobs` | Filterable, sortable list of everything fetched |
| Paste a job | `/jobs/new` | Save a posting by hand (LinkedIn, email, referral); it gets classified like any other |
| A folder of job files | `/companies` → Add sources → A folder on this computer | Name a folder a tool of yours writes exports into; each hourly check reads the new files in it, with the same preview, filter and scoring as an import. ApplyPack only reads the folder |
| A folder of postings you save | `/companies` → Add sources → A folder on this computer → Postings I save | Save a page, a PDF or a `.docx` of a posting into it and it becomes one job, scored like a paste and never filtered out; with `npm start` within a minute. ApplyPack only reads the folder |
| Import a file | `/jobs/import` | Bring jobs you already have as a file — JSON, JSON Lines, CSV or TSV. A preview shows how the columns were read and what an import would cost before anything is stored; the rows then go through the same filter and scoring as every job |
| Job detail | `/jobs/:id` | Four tabs — the posting with the AI verdict, resume match, cover letter, "is it real?" — beside status actions, details and tracking |
| Tailor resume | `/jobs/:id/target` | Posting ↔ resume side by side, live keyword score, edit in place |
| Compare | `/target` | One-shot comparison: paste any posting, pick / upload / paste any resume |
| Cover letter | `/letter` | Write a letter for a posting that isn't stored yet: pick, paste or link it, then draft |
| Applications | `/applications` | Kanban with drag-and-drop. Applied and Rejected/Ghosted are fixed; every column between them is yours to name, add and reorder ([ADR 0025](./adr/0025-custom-work-stages.md)) |
| Resumes | `/resumes` | Upload `.pdf` / `.docx` / `.md` / `.txt`, AI scan, version history, template check |
| Clean version | `/resumes/:id/render` | Re-typeset a resume that cannot be edited in place as a single-column `.docx` / `.pdf` in its own typography |
| Companies | `/companies` | Tracked boards; add new ones with a live probe that refuses bad slugs. **Watch specific companies** takes a pasted list of career-page URLs and resolves each to the board or feed behind it |
| Discovery | `/discovery` | Board candidates harvested from HN, with the discovery toggles |
| Runs | `/runs` | The last 100 runs, each as a sentence ("594 fetched · 3 new · 0 alerted"), errors in full, raw output one press away |
| Settings | `/settings` | Six tabs: General · Profile · AI engine · Notifications · Sources · Screening |

## Your data, and how to keep it


Everything lives in one Postgres database — jobs, resumes and their versions,
comparisons, cover letters, applications, and your AI keys if you pasted them
into the dashboard instead of `.env`. Nothing is sent anywhere but the AI
engine you chose and, if you set them up, your own Telegram bot or Discord
webhook.

**`npm start`'s built-in database** lives in the data folder
(`~/Library/Application Support/ApplyPack`, `%APPDATA%\ApplyPack` or
`~/.local/share/applypack`). To back it up, stop ApplyPack and copy that
folder; to restore, stop it and put the copy back. Deleting the ApplyPack
folder keeps the data, deleting the data folder removes it. The database
listens on `127.0.0.1` only (port 5434 unless something else has it), and
its password is in the folder's `db.json`.

**Docker's database** backs up with one command; it is a plain SQL dump:

```bash
docker compose exec -T postgres pg_dump -U jobhunter jobhunter > applypack-$(date +%F).sql
```

Restore into an empty database (stop the app first so nothing writes while it
loads):

```bash
docker compose stop app web
docker compose exec -T postgres psql -U jobhunter -d jobhunter < applypack-2026-09-02.sql
docker compose start app web
```

**A backup holds your secrets in clear text.** The dump and a copy of the
data folder carry everything the database holds, unencrypted: the AI,
Adzuna and France Travail keys you pasted into the dashboard, every
Telegram bot token and Discord webhook URL, your resumes, cover letters and
confirmed facts, and, in employer mode, each applicant's resume with their
name, email and phone. The data folder also holds `db.json` with the
database password. Keep backups where only you can read them. Encrypt one
before it leaves the machine (`gpg --symmetric <file>` writes `<file>.gpg`;
delete the plain copy), never commit it to a repository, and never upload
it unencrypted. Keys kept in `.env` are in neither backup; that file needs
the same care.

`docker compose down` keeps the data (it lives in the `pgdata` volume);
`docker compose down -v` deletes it. There is no undo, so take a dump first.

The database port is published on **`127.0.0.1:5433`** for `psql` and Prisma on
the host — loopback only, and 5433 so it does not collide with a Postgres you
already run on 5432. The app itself never uses that port; it reaches Postgres
over the compose network.

Deletes inside the dashboard cascade, and each confirm names what it will take:
deleting a resume takes its comparisons, its cover letters and its strength
reviews; deleting a company takes every job it posted, and with each job the
application you tracked against it.


## The worker's schedule

Six cron jobs, `TZ` from `.env`. Three of them are hourly heartbeats, and
the schedule on `/settings` → Job search → **When to search** decides
which beats do work, in the time zone saved under General (`TZ` until you pick one). With no
schedule saved, the search runs every hour and both summaries go out at
09:00.


| Cron | Job | What it does |
| --- | --- | --- |
| `mm * * * *` † | fetch | Every beat: re-check stored France Travail offers, and send what is waiting — matches held outside your alert hours, while Alerts were off or after a failed send, and careers-page changes not reported yet. Then, if fetching is on and the schedule says this hour searches: pull all sources → filter → classify → alert |
| `0 * * * *` | digest | At each of your digest times: a recap of the new and alerted jobs since the last recap, to your alert targets |
| `0 * * * *` | stale-applications | At your first digest time of the day: a nudge for applications quiet for 14+ days |
| `0 3 * * 0` | cleanup | Drop dismissed jobs older than 30 days that you do not track and no screening stands on (their source and id stay 180 days, so a board still listing one does not bring it back to be scored), AI-call ledger rows older than 400 days, expired screenings and runs older than 90 days; check for a newer release when that is switched on |
| `mm 4 * * 0` † | discovery | Re-probe pending company candidates |
| `mm 6 1 * *` † | hn-hiring | Pull the monthly HN "Who is hiring" thread |
| `* * * * *` | pack | Prepare the application packs waiting in the queue, one at a time, and tell you about the finished ones in one message. Does nothing, and leaves no row on `/runs`, while none is queued — which is always, until you switch packs on or ask for one |

A digest or stale-applications beat outside your digest times does nothing
and leaves no row on `/runs`. A fetch beat outside the schedule leaves a
row that says so.

† `mm` is a fixed minute your install picks for itself, so that every
ApplyPack in your time zone doesn't ask the same free job board in the same
second. It's stable across restarts and printed at boot (`cron: registered`
in the worker log). The three jobs that reach somebody else's server get
their own minute; the ones that only touch your alert channels and your
database run at the minute written above. See
[ADR 0035](./adr/0035-many-installs-one-set-of-boards.md).

Every cron has a matching one-shot script for manual runs:
`npm run <name>:once` while ApplyPack runs, or
`docker compose exec app node dist/scripts/<name>-once.js`, where `<name>`
is `fetch`, `digest`, `stale`, `cleanup`, `discovery` or `hn`. The digest
and stale scripts run whatever the schedule says. The fetch script is
"Fetch now" without the dashboard: it asks every source whatever the
schedule says, stores the jobs unscored while fetching is paused, and shows
on `/runs` as a `fetch-now` run. Each script ends with one line saying what
the run did, as `/runs` says it (`digest: No chat to send to`).

## Logs and health (Docker)

In Docker the worker and the dashboard log one JSON object per line, for
`docker compose logs` and any log collector; `npm start` keeps readable
lines. To read the JSON as lines:

```bash
docker compose logs -f --no-log-prefix app | npx pino-pretty
```

Both containers carry a healthcheck, so `docker compose ps` says `healthy`
or `unhealthy`. The dashboard's asks `/health`, which answers 503 when the
database is gone; it signs in with `WEB_BASIC_AUTH` when that is set. The
worker's reads the age of a file the worker touches every minute: three
missed minutes means the process is stuck or gone, and a long fetch tick
does not count. The reason for an unhealthy state is in
`docker inspect --format '{{json .State.Health}}' <container>`.


## Your own Postgres, development, and the dashboard's binding


`DATABASE_URL` in `.env` points ApplyPack at a Postgres 16 you already run;
`npm start` then leaves the built-in database alone.

For development, run the database on its own and the two processes with
watchers, from the repository root:

```bash
npm run db        # the built-in database, until Ctrl+C
npm run dev       # the cron worker
npm run dev:web   # the dashboard → http://localhost:4747
```

They find the database through `db.json` in the data folder, and so do
`npm run fetch:once` and the other scripts.

`WEB_HOST` defaults to `127.0.0.1` here on purpose. The dashboard has no
authentication unless you set `WEB_BASIC_AUTH`, so bind it wider only
together with that. (Under Docker, compose sets `0.0.0.0` for the
container and publishes the port on loopback only.)

Writes are refused when they come from another origin: a POST whose
`Origin` is not this dashboard, or whose `Sec-Fetch-Site` says
`cross-site`, gets a 403. That is what stops a page open in the same
browser from posting to your `localhost:4747`. A request with no browser
origin headers at all — `curl`, a script — is not that attack and passes.
If you put the dashboard behind a reverse proxy, pass the browser's host
through (`proxy_set_header Host $host` in nginx); a proxy that rewrites
`Host` to `localhost` makes every form look cross-origin.

The dashboard also answers only to names it knows: `localhost`, an IP
address, the name in `WEB_HOST`, and the names listed in
`WEB_ALLOWED_HOSTS` (comma-separated; `.example.com` covers every name
under it). A request under any other name gets a 403, reads included —
that is what a DNS-rebinding page, a site whose name its owner points at
127.0.0.1, would arrive as. Behind a proxy that passes `Host` through, or
when you open the dashboard by a machine name (`laptop.lan`, a Tailscale
name), list that name.

A folder under your home directory can be read only while the dashboard
listens on loopback. Bind it wider and it reads only the folders named in
`APPLYPACK_INBOX_ROOTS`, as a server does.

CLI engines (claude / gemini / codex) are simpler locally: install them
globally, log in once in your terminal, and the probe on the AI tab turns
green. Details per engine in [docs/ai-engines.md](./ai-engines.md).

> `dev:web` compiles with `tsc` and reloads with Node's `--watch` rather
> than `tsx`, a deliberate workaround: see gotcha #2 in
> [CLAUDE.md](../CLAUDE.md#gotchas-real-bugs-we-paid-for-codified-so-we-dont-pay-again).


## Hosting this for other people


ApplyPack is built as a personal tool: one person, their own machine, their
own keys. That is also the shape its sources assume. If you're putting it in
front of other people, three things change, and none of them are in the code.

**The vendors' terms become yours.** Adzuna's API is for personal research
and for publishing its listings; an organisation deploying it is on a
14-day trial and has to arrange its own licence. France Travail's licence
does not let you pass its content on to third parties, and does not let you
charge job seekers for access to it. A hosted, multi-user ApplyPack is
exactly the case both clauses are about — read them before you point either
source at somebody else's screen. Neither is on by default, and neither
appears anywhere in the UI until you paste a credential
([ADR 0034](./adr/0034-keyed-sources.md)).

DOU.ua needs no key, and its terms bind a host the same way. It is off by
default; Companies suggests it when a search names Ukraine. DOU's terms
(§2.5) forbid automated collection without DOU's consent, and license its
content CC BY-NC-SA (§3.2). A self-hosted personal install that keeps the
link back to each posting is fine. A hosted or commercial deployment needs
DOU's written consent
([ADR 0005](./adr/0005-no-linkedin-indeed-workday.md)).

**The daily obligation doesn't pause when you do.** France Travail asks for
every stored offer to be re-checked every 24 hours. ApplyPack does that at
the top of every hourly tick, above the pause switch, so pausing fetching,
having no search running or switching the source's rows off does not stop
it. It cannot run while the worker is stopped. An offer it could not
re-check for two days is withdrawn on the next tick: deleted, or kept
anonymised when it is your own application record or a screening uses it
([ADR 0034](./adr/0034-keyed-sources.md) rule 5).

**Be a good guest on the free ones.** The default sources are RSS feeds and
public APIs with no contract at all, which is a reason for more care rather
than less. Each install picks its own tick minute and its own source order,
and revalidates a feed instead of re-downloading it wherever the vendor
supports that ([ADR 0035](./adr/0035-many-installs-one-set-of-boards.md),
measurements in [docs/scale-plan.md](./scale-plan.md)). All of that is
per-install, so give each instance its own database rather than sharing one
— which is the default anyway.

One practical note: compose binds the dashboard to `127.0.0.1` on purpose.
Exposing it is your call and your reverse proxy; ApplyPack has no user
accounts, and its only lock is the one `user:password` pair in
`WEB_BASIC_AUTH`.

