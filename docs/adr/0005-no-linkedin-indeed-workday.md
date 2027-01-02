# 0005 — Never scrape LinkedIn / Indeed / Workday

**Status:** Accepted (re-confirmed every phase) — amended by
[0034](./0034-keyed-sources.md) (rule 3, keyed access under a vendor's
licence) and [0036](./0036-watchlist-reads-published-data-only.md) (rule 2,
which AI-bot bans bind us); see the 2026-09-24 addendum

## Context

Three sources keep coming up as "but if you just added them you'd
double your coverage":

- **LinkedIn Jobs** — biggest dataset, anti-bot is Cloudflare + Akamai
  + custom JS. Logged-in scraping = account-ban risk. Logged-out
  scraping breaks every 2-3 weeks. There's no public partner API for
  individual users.
- **Indeed** — used to have a partner API, deprecated. RSS for some
  searches exists but is unreliable. Heavy anti-bot.
- **Workday** (`*.myworkdayjobs.com`) — uses POST with dynamic
  `facetCriteria` that varies per company. No standard public endpoint.
  Very fragile per-company integration.
- **Wellfound, YC Work-at-a-Startup** — both have anti-bot or require
  login. Same concerns.

Tools like **JobSpy** wrap a headless-browser scraper of LinkedIn /
Indeed / Glassdoor / ZipRecruiter into one Python library. Tempting,
but it's grey-zone scraping at scale.

## Decision

**Never add any of these.** No LinkedIn / Indeed / Glassdoor / Workday
/ Wellfound / JobSpy / scrapers of any kind. This rule is in `CLAUDE.md
:: DO NOT` and `SPEC.md :: Hard exclusions`.

## Consequences

✅ The whole project is OK to share publicly on GitHub. Every source
we use exposes an explicitly-public API (Greenhouse, Lever, Ashby,
Workable, SmartRecruiters) or a public RSS feed (LaraJobs, WeWorkRemotely,
golangprojects, HN's Algolia).
✅ Zero risk of LinkedIn account bans, Indeed IP blocks, or
"this person scrapes our jobs" flags in HR systems.
✅ Sources don't break weekly when their anti-bot rules update.
✅ The project's `User-Agent` is honest — `applypack/0.11
(+https://github.com/applypack/applypack)` — and we explicitly probe
endpoints that ATSes intend us to call.

❌ We miss roles posted only on LinkedIn / Indeed / Glassdoor. The
mitigation is twofold:
1. Many such roles ALSO appear on Greenhouse / Lever / Ashby (what we
   already cover) or get linked from HN's Who-Is-Hiring (which we parse).
2. Once a target company is identified by any means, the user can add
   it manually via `/companies` if it's on a supported ATS.

❌ We pass on roles posted exclusively on Workday. Big employers
(Salesforce, Adobe, Coinbase) live there. Acceptable cost.

## When to revisit

Never, for the listed sources, while their TOS forbids automated
access. If LinkedIn ever offers a free public API for individual users
(unlikely), this ADR gets updated with a new "Status: Superseded" note.

## Addendum (2026-08-31) — Evaluated, not supported

Register of every source we investigated and decided NOT to fetch, so the
same investigation never gets redone. Two standing rules extend the
original decision (from the feature-expansion-plan ground rules):

1. A `robots.txt` that disallows the API path we would call is a stated
   refusal — binding, not a technicality to route around.
2. A robots.txt that bans AI agents is equally binding for this project:
   every fetched description is fed into an AI classifier, so fetching under
   a different User-Agent would do exactly what the ban refuses.

   **Amended 2026-09-04 (ADR 0036).** "AI agents" means the crawlers of the
   backend *this install actually runs* — an install on Gemini is bound by
   `Google-Extended`, one on Codex by `GPTBot`, one on Claude by `ClaudeBot`
   (`ai-engine.ts:PROVIDER_AI_TOKENS`). It is not every AI-adjacent token in
   existence: a site that blocks ByteDance's `Bytespider` or Common Crawl's
   `CCBot` has refused a scraper and a dataset builder, not a person's own
   job-search tool reading one page they asked for. Measured on 16 European
   companies, the wider reading refused 3 of them, including one
   (swmansion.com) that published `Content-Signal: ai-input=yes` and
   `Allow: /` in the same file. Cloudflare's `Content-Signal` is read
   alongside: `ai-input=no` refuses us outright, `ai-input=yes` is a
   permission that outranks a group aimed at somebody else's bot.
3. (2026-09-04, ADR 0034) robots.txt governs crawling; a vendor's own
   published licence governs keyed access. An API reached at one documented
   endpoint with a credential the vendor issued to us, under terms we
   accepted, is admitted when — and only when — those terms permit our use,
   and every obligation they impose is implemented in code. Rule 1 still
   rejects a host whose only refusal is robots; rule 2 still rejects a host
   that names AI agents.

| Source | Verdict | Reason (verified date) |
|---|---|---|
| Workday | never | this ADR |
| LinkedIn / Indeed / Glassdoor / Wellfound | never | this ADR; Glassdoor and Dice additionally sit behind anti-bot protection |
| JustJoin.it | rejected | `robots.txt` `Disallow: /api/`; the only structured feed is `/api/candidate-api/offers` (2026-08-31) |
| NoFluffJobs | rejected | `robots.txt` `Disallow: /api/`; the only structured feed is `/api/search/posting` (2026-08-31) |
| NoDesk | rejected | `robots.txt` bans AI bots site-wide (ClaudeBot, GPTBot, CCBot, Google-Extended `Disallow: /`) + `ai-train=no` content signal; our pipeline feeds every description into Claude (2026-08-31) |
| echojobs.io | rejected | API behind a bot-protection checkpoint; `robots.txt` disallows `/api` |
| Torre | rejected | public API caps responses at ~20 rows with no working pagination |
| Comeet | rejected | requires a per-tenant token not derivable from a public board page |
| The Muse | not used | very high volume, low match density |
| Welcome to the Jungle | not used | no public API; its search backend's keys rotate per run and are referer-locked (2026-09-03) |
| TrueUp / Remote Rocketship / DevRelX / Tecnoempleo / JobFluent | not used | no structured public feed found |
| DOU.ua | adopted (v1.30.0) | RSS at `/vacancies/feeds/` is DOU's own interface (`utm_source=jobsrss`); `robots.txt` names no AI bots and allows the path; legal §2.5 forbids automated collection without consent and §3.2 licenses content CC BY-NC-SA — fine for a self-hosted personal tool with the link-back kept, a hosted or commercial deployment needs written consent. Fetched with the project User-Agent (the default RSS UA gets 403) (2026-09-03) |
| Djinni | adopted (v1.31.0) | RSS at `/jobs/rss/` with the site's filters; `robots.txt` disallows only `/jobs2`, `/q`, `/developers`, `/free-jobs`, `/set_lang`, names no AI bots; terms cover posting and fees only. Items carry no location — it lives in the filter — and an unknown `primary_keyword` answers the whole feed, so the fetcher keeps only rows whose category is the requested keyword (2026-09-03) |
| solid.jobs | adopted (v1.34.0) | public offers API with a mandatory `campaign` slug that rides in every offer URL as the link-back; `robots.txt` `Allow: /` for every agent, AI crawlers named explicitly; 300 requests/min per IP, we make 3 per tick (2026-09-03) |
| GermanTechJobs.de / DevITjobs.uk / DevITjobs.nl | adopted (v1.35.0) | `/rss` is the sites' own syndication (`utm_source=our_rss_feed` in every link); `robots.txt` disallows only apply links, push-worker files and `*.gz` / `*.php`; ETag + Last-Modified honoured (304), one conditional request per site per tick (2026-09-03) |
| Landing.jobs Atom feed | adopted (v1.36.0) | `/feed` allowed while `/api/` is disallowed — the feed only, with the board's own `lj:` location fields; links carry `utm_source=rss` (2026-09-03) |
| JobTech JobSearch (Arbetsförmedlingen) | adopted (v1.37.0) | Sweden's public employment service publishes every ad through an open, key-less API under CC0; no robots.txt is served; `limit` ≤ 100, `offset` ≤ 2000 — we read at most three pages an hour (2026-09-03) |
| Personio XML feed | adopted (v1.38.0) | the vendor's documented public feed (`developer.personio.de` get_xml), one request per slug per tick; per-company hosts serve no robots.txt; an unknown slug redirects to personio.com and is refused, never followed (2026-09-03) |
| Teamtailor JSON Feed / RSS | adopted (v1.39.0) | the vendor documents `jobs.rss` as public data and serves `jobs.json` beside it (JSON Feed with schema.org JobPosting); one request per board per tick; a custom career domain is read only as the user's own token, never crawled for (2026-09-03) |
| Jooble | rejected | documented API, but "a total lifetime limit of 500 requests per key", snippets only, API terms unpublished (2026-09-03) |
| Reed.co.uk | rejected | `robots.txt` `Disallow: /api/` in the group that names AnthropicBot (2026-09-03) |
| Bundesagentur für Arbeit Jobsuche | rejected | an app backend behind a leaked client id, not a published API; Nutzungsbedingungen 2a(3) forbid reading content through interfaces for data collection (2026-09-03) |
| EURES | rejected | no official API; only a reverse-engineered frontend backend with stub descriptions (2026-09-03) |
| Work.ua / Robota.ua | rejected | every listing path (Work.ua) or every path incl. robots.txt (Robota.ua) answers a Cloudflare challenge; no feed, partner API is employer-only (2026-09-03) |
| Happy Monday | rejected | `robots.txt` `Disallow: /` for ClaudeBot, GPTBot, CCBot + `ai-train=no` (2026-09-03) |
| GRC.ua | not used | undocumented frontend JSON (`/api/job/listing`), tiny IT slice (2026-09-03) |
| JOIN (join.com) | not used | undocumented `api/public/companies/{id}/jobs` served token-less for its own pages, best structured location data of any EU ATS, 5 rows per page; robots welcomes AI bots (2026-09-03). Not used by the owner's decision of 2026-09-03: the endpoint is undocumented |
| Softgarden / HiBob / Jobvite / Factorial / Jobylon / Freshteam | rejected | token-only (Softgarden also `Disallow: /api/`); Jobylon's feed hash comes from support; Freshteam is discontinued (2026-09-03) |
| SAP SuccessFactors / Oracle Cloud HCM / iCIMS / Cornerstone | rejected | `career4.successfactors.com` `Disallow: /`; Oracle's `recruitingCEJobRequisitions` is documented "for Oracle internal use"; iCIMS and Cornerstone are gated (2026-09-03) |
| eurotechjobs.com / europeremotely.com | rejected | ClaudeBot + GPTBot `Disallow: /`; `Disallow: /` + HTTP 403 (2026-09-03) |
| swissdevjobs.ch / bulldogjob.pl / theprotocol.it / it.pracuj.pl / rocketjobs.pl | rejected | Cloudflare challenges (swissdevjobs even on robots.txt); bulldogjob `Disallow: /feeds`; rocketjobs `Disallow: /api/` like JustJoin (2026-09-03) |
| relocate.me / iamexpat / remote-europe.com / Lobby X / jobs.ua | rejected | no feed; no feed; dead TLS; `Disallow: /feed/`; HTML only (2026-09-03) |
| Landing.jobs JSON API | rejected (Atom feed usable) | `Disallow: /api/`; `/feed` is allowed (2026-09-03) |
| Talent.com / Otta / XING / StepStone / Honeypot | rejected | no public API (2026-09-03) |
| Adzuna | adopted (v1.42.0) under rule 3 | API terms (read 2026-09-04) permit personal research and publishing listings with the "Jobs by Adzuna" label, 25/min, 250/day, 1 000/week, 2 500/month; the label, the four-a-day cadence, the ten-row ceiling, the snippet note and key redaction are code (ADR 0034) |
| France Travail (Offres d'emploi v2) | adopted (v1.43.0) under rule 3 | not Etalab: its own "Licence de réutilisation de la base de données des offres d'emploi" — source + date + licence link on every offer (art. 4), poll at least every 24 h and mirror deletions (5.2), show the whole offer (5.3), anonymise withdrawn offers (7); 4 calls/s per application |
| Hireology | not used | no feed or JSON listing found for a board: `careers.hireology.com/<slug>` is HTML, and `.json`, `/jobs.json`, `/feed`, `.rss`, `/rss` and `/api/jobs` under it answer 404. `robots.txt` allows everything and each posting page carries a `JobPosting` block, so a fetcher would parse HTML and make one request per posting. The partner API was not read (2026-12-30, #821) |
| The Jobs API | rejected | a paid service that collects postings from many boards and serves them on, Workday rows included; the key is a 14-day trial and then a subscription, while a keyed source is a free account of the user's own (ADR 0034) (2026-12-26, #821) |
| FreshRemoteRoles | not used | a key-less JSON API and RSS that `robots.txt` and the terms allow, but all 84 listings sampled across its catalogue lead to `jobs.ashbyhq.com`, which the Ashby fetcher reads directly. The API gives its own listing page, not the apply link, and its `published_at` is the day the board first listed the job: 19 of 36 tech listings from its seven-day feed were over a week old on Ashby. Look again if it gives the original link and date and covers more than Ashby (2026-12-31, #903) |

Sources verified usable on 2026-09-03 (DOU.ua, Djinni, solid.jobs, the
GermanTechJobs / DevITjobs feeds, Landing.jobs Atom, JobTech Sweden,
Personio, Teamtailor, Homerun, d.vinci) are specified in
[country-search-plan.md §0.5](../country-search-plan.md); a row lands here
when one is adopted or dropped at implementation time.

Counter-example that shapes the rule: 4dayweek.io disallows `/api/` but
explicitly allows `/api/v1` and `/api/v2` — so the F2 fetcher uses the
allowed `/api/v2/jobs`, not the unversioned path.

## Addendum (2026-09-24): what changed since

- **"`applypack/0.11 (+https://github.com/applypack/applypack)`".** Since
  v0.11.1 the version in the User-Agent is `package.json`'s major.minor,
  read when the module loads, so it follows every release (`applypack/2.18`
  at v2.18.3). See `src/http.ts:DEFAULT_USER_AGENT`.
- **"Every source we use exposes an explicitly-public API ... or a public
  RSS feed".** The public boards still do, and the feeds now come in more
  formats: Atom, Personio's XML, Teamtailor's RSS, and any RSS or Atom
  job feed a watched company publishes (`src/fetchers/feed.ts`). Two kinds
  of source fall outside the sentence. Adzuna and France Travail are keyed
  APIs used under the vendor's licence (rule 3 above,
  [0034](./0034-keyed-sources.md)). The change watch reads the HTML of one
  careers page the user pasted and keeps only a hash of its text; it never
  reads a posting out of it (`src/fetchers/career-page.ts`,
  [0036](./0036-watchlist-reads-published-data-only.md)).
- **Single pages.** Beyond the sources, the project reads single HTML
  pages: a posting URL the user pastes (`src/jobs/posting-url.ts`), the
  liveness check's read of a posting page
  ([0016](./0016-liveness-ladder.md)) and the change watch above. Each goes
  through `src/jobs/posting-url.ts:checkPostingUrl`, which refuses the hosts
  this ADR names.
- **Rule 2, "the backend this install actually runs".** Since v2.9.4 the
  binding set is every engine that may read what we fetch: the enabled list
  with its skipped engines, the last resort and `AI_PROVIDER`
  (`src/ai-engine.ts:bindingProviders`). Each vendor also binds by more than
  one token: `Claude-User` and `Claude-SearchBot` bind beside `ClaudeBot`
  (`src/ai-engine.ts:PROVIDER_AI_TOKENS`).
