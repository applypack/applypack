# 0067 — Read a bounded window of Cerulean listings

**Status:** Accepted (2026-12-02).

## Context

Cerulean lists roles across luxury employers. Its public Search API returns recent openings first and accepts one country per query. Its index is rebuilt every four hours, and a listing's `description` is an excerpt cut at 300 characters. The terms ask for two things: credit wherever the data is shown, and a link from each listing to its page on Cerulean. [Search API and reuse terms](https://ceruleanjobs.com/about/developers/)

## Decision

Seed one optional source, disabled by default, read at most once in four hours. It is the first source called for by a sector rather than a place: the "Sources for your searches" card offers it only to a search whose resume (`Resume.industries`) or own words name the luxury trade (`starter-packs/suggest.ts:luxuryFit`), and anyone else can still switch its row on by hand. Each read requests up to three pages of 48 postings, starting with the newest. If every active search together specifies exactly one country and no region, ask the API for that country. For broader searches, read the global feed and let ApplyPack apply the searches locally.

Use the listing slug as its external ID and the named house as its employer. Credit Cerulean alongside listings and in notifications, and link to the original listing by the address the API gave, with nothing added: a referral tag would tell the vendor which of its visitors run ApplyPack. The stored description ends with a line saying it is an excerpt, as Adzuna's does, because the classifier scores what it is given.

Three guards, because the source is somebody else's API and nobody's search depends on it. Six failed reads in a row (a day) switch the row off by themselves — never on a network failure, which is the machine being offline — and Companies → Quiet sources says so, with the row's own switch to turn it back on (`source-health.ts:switchesOff`). A page of rows none of which reads is a failure, not an empty board. The link is built from the slug, so nothing the API appends to an address is kept, and a redirect of the API itself is refused.

## Consequences

An installation can enable the source without an account or API key, and one whose searches are about software is never shown it as a suggestion. A fit score on a Cerulean posting rests on 300 characters; the full text is one click away, and Compare or a pack reads only what is stored. The bounded read can miss postings during a large influx or after downtime. Downloading the entire index each hour would impose more load on both services. Querying each country independently would make request volume depend on profile configuration.

## When to revisit

Revisit the window if Cerulean adds a change cursor or users regularly miss new postings between reads.
