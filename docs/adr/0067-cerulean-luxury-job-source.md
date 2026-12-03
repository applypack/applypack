# 0067 — Read a bounded window of Cerulean listings

**Status:** Proposed (2026-12-02).

## Context

Cerulean lists roles across luxury employers. Its public Search API returns recent openings first and accepts one country per query. Its index is refreshed throughout the day. [Search API and reuse terms](https://ceruleanjobs.com/about/developers/)

## Decision

Seed one optional source, disabled by default. Each read requests up to three pages of 48 postings, starting with the newest. If every active search together specifies exactly one country and no region, ask the API for that country. For broader searches, read the global feed and let ApplyPack apply the searches locally.

Use the listing slug as its external ID and the named house as its employer. Credit Cerulean alongside listings and in notifications, and link to the original listing with `utm_source=applypack`, `utm_medium=feed` and `utm_campaign=jobs-feed`. Keep other query parameters and the fragment.

## Consequences

An installation can enable the source without an account or API key. The bounded read can miss postings during a large influx or after downtime. Downloading the entire index each hour would impose more load on both services. Querying each country independently would make request volume depend on profile configuration.

## When to revisit

Revisit the window if Cerulean adds a change cursor or users regularly miss new postings between reads.
