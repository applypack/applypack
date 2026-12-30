# 0048 — Applicants' resumes are redacted before any model reads them, and they expire

**Status:** Accepted (2026-09-09); see the 2026-09-24 addendum

## Context

Every AI call in ApplyPack carried the owner's own data until employer
mode; a screening carries other people's. Ukrainian and European CVs put a
photo, a date of birth, marital status and citizenship in the header, and
under GDPR art. 5 / 22 and the AI Act's Annex III a hiring tool that reads
them is the textbook high-risk case. The candidate side's `Resume` rows are
also read as the owner's own evidence (`store.ts:listOtherResumeSkills`),
so an applicant stored there would start "proving" the owner's skills.

## Decision

- **Own tables, one screening each.** `Screening` → `Applicant` →
  `ScreeningVerdict`, cascading on delete; no talent pool across
  screenings, and nothing in `src/resume/` reads them.
- **Redaction cannot be switched off.** `screening/redact.ts` removes the
  name (and its parts, reversed, hyphen halves), emails, phones, links,
  date of birth, age, marital status and children, gender, citizenship (an
  explicit field, or a bare demonym beside one), a street address, and the
  years on education lines; the city stays because a location gate needs
  it. Name and contacts go to columns of their own, shown to the person
  only; the model reads "Applicant №N". `findLeaks` runs on every
  applicant at intake and again on the scorecard, and the audit line says
  what was removed.
- **Retention is a date, and the cleanup cron enforces it.**
  `Screening.retainUntil` = creation + `AppSettings.screeningRetentionDays`
  (90 by default, 7–365); the weekly cleanup deletes what has passed it,
  files and verdicts included; "Delete with files" does it now, and "Keep
  N more days" extends one screening.
- **The engine is the employer's problem, said out loud.** A screening
  page and the settings tab warn when the first engine in the chain is a
  personal-subscription CLI — the defensible path for other people's data
  is an API under a data-processing agreement or a local model — and they
  do not block. A copy-ready notice for applicants sits on the settings
  tab (`screening/notice.ts`).

## Addendum (2026-09-09): versions of one person

The first live batch had one person's seven resumes, and the intake parked
six as "duplicates", unscored. Only a byte-for-byte repeat of a file is a
duplicate now, and it is never added; the same email, phone or a
near-identical text is a second document of an applicant already listed
(`sameAsId`, "also №N") and is scored like any other — which version to
keep is the person's call, one tick away. A folder dropped whole keeps
each file's folder path on its name, so "Ivan Petrenko/CV.pdf" stays
readable; photos and spreadsheets in it are left out rather than listed.

## Consequences

✅ Blind screening by construction, minimisation by cascade, a retention
policy that runs without anyone remembering it. ❌ Redaction is regex over
text: a name that is not the first line and not a "Name:" field is not
found (the scorecard's leak line says so), a photo is not text and is
simply never extracted, and a demonym on a language line stays because it
is a language. None of this is a substitute for the notice, the DPIA or
the DPA, which are the employer's.

## When to revisit

A leak-line hit on a real batch that a rule could have caught; a
jurisdiction that requires a bias audit the tool cannot produce (it holds
no protected-group data by design).

## Addendum (2026-09-24): what changed since

- The "Delete with files" button is "Delete screening" now. It removes the
  screening, the uploaded copies and every verdict from the database, and
  leaves the user's own files on disk (`src/web/pages/screen-detail.tsx`).

## Addendum (2026-09-28): religion, health, and a leak waits for a person

- **Religion and health are redacted too** (TASKS E5, the plan's Q8): the
  special-category data a DACH or Polish CV still states in its personal
  block. Only in the shape of a field — "Konfession: …", "Stan zdrowia: …",
  "Disability: …" — plus a bare faith on a birth or family line, the way a
  bare demonym is citizenship there. The words alone name products, domains
  and employers ("Health tech", "Christian Dior"), and they stay.
- **A leak holds the applicant back** (TASKS E4, Q6). The leak check used to
  run and log while the text went to the model anyway, which broke the
  promise this ADR makes. An applicant it flags is now stored as `held`: no
  queue reads it, the table groups it as "Held for a look", and its scorecard
  names what kind of thing leaked (never the value) beside the redacted text.
  **Score it anyway** releases it: the person has read what the model would
  read.
- **A cover letter is kept for the person, not the model** (TASKS E3, the
  plan's Q9). A letter in an upload was scored as a second document of its
  writer ("also №K") — the model read a page of self-description as if it
  were a resume. It is now attached to its applicant's row in
  `applicant_letter`, shown on the scorecard, never scored and never sent to
  a model, so it needs no redaction. It is deleted with its applicant, and so
  with the screening's retention. A letter whose writer's resume did not come
  with it is not kept.

## Addendum (2026-12-30): the cleanup keeps a posting a screening stands on

A screening hangs off its `Job` with a cascade, and the weekly cleanup
deletes a Dismissed job a month after it was found. A screening opened on
such a job went with it, months before its own date, and the run counted
one job (#833). The cleanup now passes over a job that has a screening; the
job goes with a later cleanup, once the screening is gone. Deleting a source
still takes its jobs and their screenings, because the person asked for it,
and the question names both the screenings and the applicants. The France
Travail mirror keeps the screening too and empties its posting text, as that
board's licence asks (ADR 0034, addendum 2026-12-30).
