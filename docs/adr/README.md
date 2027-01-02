# Architecture Decision Records

Each ADR is one screen of "we made decision X because Y, here are the
tradeoffs we accepted". They exist so future-us doesn't waste an
afternoon re-litigating a settled decision.

Format: title, status, context (what problem), decision (what we did),
consequences (what we accept).

An accepted ADR is never rewritten. When a later ADR changes it, the newer
one says so in its status line and the older one links back ("amended by",
"extended by", "superseded by"). A fact that changed without a new decision
gets a dated addendum at the end of the ADR.

## Index

- [0001 — Hono not Express](./0001-hono-not-express.md)
- [0002 — Worker and web as separate processes](./0002-worker-and-web-as-separate-processes.md)
- [0003 — No queue, just node-cron](./0003-no-queue-just-node-cron.md)
- [0004 — One active profile, not multi-tenant](./0004-single-active-profile.md) — *superseded by 0028*
- [0005 — No LinkedIn / Indeed / Workday](./0005-no-linkedin-indeed-workday.md) — *amended by 0034, 0036*
- [0006 — Discovery via HN parser, not ATS-vendor lists](./0006-discovery-via-hn-parser.md)
- [0007 — One AI provider seam: Messages API or Claude Code CLI](./0007-ai-provider-seam.md) — *extended by 0013, 0014, 0027, 0055*
- [0008 — Resume module lives in the web process, files in Postgres](./0008-resume-module-in-web.md) — *amended by 0063*
- [0009 — Web tools through the AI seam, for job verification only](./0009-web-tools-for-job-verification.md)
- [0010 — Two scores: live keyword coverage in the browser, AI match on demand](./0010-two-scores-live-keywords-vs-ai-match.md) — *amended by 0012, 0038*
- [0011 — PDF resume text comes from unpdf, not a hand-rolled parser](./0011-pdf-extraction-via-unpdf.md)
- [0012 — The resume-match score is computed by application code, not by the model](./0012-deterministic-match-score.md) — *amended by 0044, 0045*
- [0013 — AI engine is chosen at runtime from AppSettings, with a Gemini CLI backend](./0013-runtime-ai-engine.md) *(extends 0007)* — *amended by 0014; extended by 0027*
- [0014 — AI engines form a priority chain with automatic failover](./0014-ai-engine-chain.md) *(extends 0013)* — *extended by 0027, 0060*
- [0015 — The profile is drafted from the resume scan, never written by AI](./0015-profile-draft-from-resume-scan.md)
- [0016 — Job liveness via a free three-rung ladder before AI verify](./0016-liveness-ladder.md)
- [0017 — Starter-pack entries pin a hand-verified board](./0017-starter-packs-pin-verified-boards.md) — *extended by 0040*
- [0018 — Cross-listing is annotated, never merged](./0018-simhash-annotates-never-merges.md)
- [0019 — Source health is a per-company streak; `empty` resets it but does not prove health](./0019-source-health-streaks.md) — *amended by 0035*
- [0020 — The fact gate blocks fabrication, not imprecision](./0020-fact-gate-blocks-fabrication-not-imprecision.md)
- [0021 — Cover letters generate from stored inputs only](./0021-cover-letters-stored-inputs-only.md) — *extended by 0042*
- [0022 — Fences make untrusted text data, and an attempt evidence](./0022-prompt-fences-for-untrusted-text.md)
- [0023 — Trust is apply-link flags, not a score](./0023-apply-link-flags-not-a-trust-score.md)
- [0024 — Funnel history is an append-only stage ledger](./0024-append-only-stage-ledger.md) — *amended by 0025*
- [0025 — Work columns are user-defined; fixed entry and exits](./0025-custom-work-stages.md)
- [0026 — Database tables are snake_case, mapped with `@@map()`](./0026-snake-case-table-names.md)
- [0027 — Per-engine AI keys live in the database, `.env` as fallback](./0027-ai-keys-in-the-database.md) *(extends 0013 and 0014)*
- [0028 — Several searches run in parallel, scored by one call per posting](./0028-parallel-searches-one-call-per-posting.md) *(supersedes 0004)* — *amended by 0064*
- [0029 — A comparison is a quick check by default; suggestions are a second call](./0029-quick-check-and-lazy-suggestions.md) — *amended by 0042, 0043, 0044*
- [0030 — The strength review grades; the code scores](./0030-resume-strength-review.md)
- [0031 — A job's location is three columns next to the string, filled by hints and a parser](./0031-structured-location-columns.md)
- [0032 — A search hunts in countries and groups; the classifier's place may only narrow the parser's](./0032-profile-countries-and-the-classifier-place.md)
- [0033 — A search says where its candidate lives; the model decides whether a posting is open to them](./0033-residence-and-relocation.md)
- [0034 — A vendor's own licence governs keyed access, and the vendor's terms are code](./0034-keyed-sources.md)
- [0035 — Many installs, one set of boards: spread the tick, shuffle the walk, revalidate](./0035-many-installs-one-set-of-boards.md)
- [0036 — Watched companies are checked by reading what a site publishes for machines, never by rendering it](./0036-watchlist-reads-published-data-only.md) — *addendum 2026-09-28: a page drawn in the browser is pasted*
- [0037 — Suggestions carry replacement text; the fact gate decides what is applicable](./0037-suggestions-carry-replacement-text-gated-in-code.md) — *extended by 0042; amended by 0044*
- [0038 — Save patches the user's .docx in place; text-only versions are the fallback](./0038-save-patches-the-users-docx-in-place.md) *(supersedes the text-only consequence of 0010)* — *extended by 0039, amended by 0059*
- [0039 — A resume that cannot be patched is re-typeset from JSON Resume, in the user's own typography](./0039-clean-render-from-json-resume.md) *(extends 0038)* — *extended by 0059*
- [0040 — The default source set is the aggregators; employer boards are starter packs](./0040-default-sources-are-the-aggregators.md) *(extends 0017)*
- [0041 — Alerts go through a channel seam; Telegram and Discord are its first two channels](./0041-notification-channels.md)
- [0042 — The verifier's company facts are context for the match, never evidence](./0042-company-facts-are-context-never-evidence.md) *(extends 0021 and 0037)*
- [0043 — A posting refreshed from the company's own listing keeps its original and is re-judged](./0043-refresh-the-posting-from-the-companys-own-listing.md)
- [0044 — The posting is read once, on its own, and the reading is kept](./0044-the-posting-is-read-once-on-its-own.md) — *amended by 0045*
- [0045 — The resume text decides whether a keyword is present](./0045-the-resume-text-decides-presence.md) *(amends 0012 and 0044)*
- [0046 — The resume's domains are read at scan time and compared with the posting's](./0046-the-resumes-domains-are-read-at-scan-time.md)
- [0047 — A screening scores evidence, not keywords, and a person decides](./0047-screening-scores-evidence-not-keywords.md) — *extended by 0050, which supersedes its score formula*
- [0048 — Applicants' resumes are redacted before any model reads them, and they expire](./0048-applicant-data-is-redacted-and-expires.md)
- [0049 — Employer mode is a switchable mode, not a second product and not a card](./0049-employer-mode-is-a-mode-not-a-product.md)
- [0050 — The rubric is a list of criteria the person chooses, answered one by one with a quote](./0050-the-rubric-is-a-list-of-criteria-the-person-chooses.md) *(extends 0047; supersedes its score formula)*
- [0051 — A shortlist is compared head to head, twice, and the comparison is never a score](./0051-a-shortlist-is-compared-head-to-head-twice.md)
- [0052 — Calibration reports agreement with the person's decisions and never tunes the rubric by itself](./0052-calibration-reports-agreement-and-never-tunes-the-rubric.md)
- [0053 — Uniqueness lives in the database, and a row's state is written with the row](./0053-uniqueness-lives-in-the-database.md)
- [0054 — `npm start` runs ApplyPack with a built-in Postgres; Docker is the server option](./0054-npm-start-runs-a-built-in-database.md)
- [0055 — Every AI attempt is a ledger row, and a bill, a plan and a local model are never added together](./0055-every-ai-attempt-is-a-ledger-row.md) *(extends 0007)*
- [0056 — A company can be muted, and a company applied to can rest, before any AI reads its postings](./0056-mute-an-employer-and-a-reapply-window.md)
- [0057 — A model on this machine is an engine of its own, and it is held to its window](./0057-a-local-model-is-an-engine-of-its-own.md) *(extends 0013/0014)* — *extended by 0060*
- [0058 — How strongly the text shows a term counts, a little (score v6)](./0058-evidence-strength-counts-a-little.md) *(amends 0012/0045)*
- [0059 — The Tailor page edits the resume as a document, and a save is always one](./0059-the-tailor-page-edits-the-resume-as-a-document.md) *(extends 0038/0039)*
- [0060 — An engine takes the tasks it is given, and the order decides among those that take one](./0060-an-engine-takes-the-tasks-it-is-given.md) *(extends 0014/0057)*
- [0061 — The interface speaks several languages; what a model writes stays English](./0061-the-interface-speaks-several-languages.md) — *addendum 2026-10-06: the worker and the browser modules follow later*
- [0062 — Rows the user brings are read from what they hand over, and nothing is fetched](./0062-rows-the-user-brings-are-read-never-fetched.md)
- [0063 — The worker prepares an application pack for a strong new match](./0063-the-worker-prepares-an-application-pack.md) *(amends 0008)*
- [0064 — The classifier reports facts, and code computes the fit score](./0064-the-fit-score-is-computed-from-facts.md) *(amends 0028)*
- [0065 — Interview preparation reads the person's own history, for one posting](./0065-interview-preparation-reads-the-persons-own-history.md)
- [0066 — A tailored copy belongs to its posting; the resume changes from its own page](./0066-a-tailored-copy-belongs-to-its-posting.md)
- [0067 — Read a bounded window of Cerulean listings](./0067-cerulean-luxury-job-source.md)
- [0068 — A link that deceives is blocked where links are drawn](./0068-dangerous-links-are-blocked-where-links-are-drawn.md)
- [0069 — Known phishing hosts are an opt-in download, checked locally](./0069-known-phishing-hosts-are-an-opt-in-download.md)
- [0070 — A practice answer is marked by a model and held to the person's own words by code](./0070-practice-answers-are-marked-on-the-persons-own-words.md)
- [0071 — A spoken answer is heard by a model in the person's own browser](./0071-a-spoken-answer-is-heard-in-the-browser.md)
- [0072 — A practice round asks prepared questions and follows up by counting](./0072-a-practice-round-is-held-without-a-plan-call.md)
- [0073 — The interviewer's voice is the best one already on the computer](./0073-the-interviewers-voice-is-picked-from-what-is-here.md)
- [0074 — Practice has a page of its own, and one way to take it away](./0074-practice-has-a-page-of-its-own.md)
- [0075 — What practice shows about a person is counted from the answers, never stored](./0075-what-practice-shows-is-counted-from-the-answers.md)
- [0076 — A practice interview can be held in Ukrainian](./0076-a-round-can-be-held-in-ukrainian.md)
- [0077 — Questions from a real interview are typed in and asked again](./0077-questions-from-a-real-interview-are-typed-and-asked-again.md)

## When to write a new one

Add an ADR when:
- The decision is non-obvious from the code alone
- A future contributor (or you, in 6 months) might reasonably want to undo it
- You can articulate at least two alternatives you considered

Skip an ADR for: dependency picks (zod, pino — obvious), code style
choices (covered in CLAUDE.md), trivial naming.
