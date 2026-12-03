# 0068 — A link that deceives is blocked where links are drawn

**Status:** Accepted (2026-12-02). Narrows [0023](./0023-apply-link-flags-not-a-trust-score.md): its flags still never hide a row, but one of them now takes the link away.

## Context

Every address ApplyPack shows or sends came from outside: a feed, an imported file, a saved page, a model's web search, a contributor's new source. `safeHref` refused anything that is not http(s) and let everything else through, so a posting whose link read `https://boards.greenhouse.io@evil.example/` was one click away in the dashboard and in a Telegram message. ADR 0023 decided against a trust score because there were no scam postings to tune one on. That still holds; what changed is that a source now arrives from an outside author, and the question "what if its links go somewhere they should not" has to have an answer in code.

## Decision

`src/link-safety.ts:linkDanger` (pure) names five shapes of address that deceive by construction, each true by definition rather than tuned:

- a name before an `@` (the site shown is not the site opened);
- a bare IP address, in any notation, or this machine;
- a host name that mixes Latin with Cyrillic or Greek letters in one label, or a Cyrillic label made only of letters drawn like Latin ones under a Latin top-level domain;
- a well-known site's whole domain in front of somebody else's (`linkedin.com.jobs-verify.example`), one country code after it excepted (`google.com.ua`);
- a path that ends in a program (`.exe`, `.scr`, `.apk`, `.dmg` …).

`web/format.ts:safeHref` asks it, and `safeHref` is already the one place an outside address becomes a link — every page, and both notification channels through `notify/lines.ts:hasApplyLink`. So the block is one line and covers all of them.

The posting is kept and so is its address (`httpHref` is the storage rule: http(s), whatever it leads to). The job page says the link was blocked, why, and which source brought the posting, with the address as text. `apply-link.ts` adds `apply-url-dangerous` to `Job.redFlags`, and Companies → **Blocked links** counts those postings by source.

## Consequences

A dangerous link cannot be clicked from ApplyPack or arrive in a message from it. A user who knows the address is fine can still read it and type it. The rules catch disguise, not reputation: an ordinary-looking domain that hosts a phishing page passes. Saying more than that takes a list of known bad hosts, which is a request to a third party and therefore its own opt-in decision. Rows stored before this release get the flag from `backfill-apply-link-flags.js`; the block itself needs no backfill, because it is read off the address on every render.

## When to revisit

If a rule blocks a real posting's link, the rule goes or narrows: a false block costs a user an application. If scam postings start to appear in the flags, that is the corpus ADR 0023 was waiting for.
