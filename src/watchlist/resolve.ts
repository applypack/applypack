import { AtsType } from '@prisma/client';
import { HttpError } from '../http';
import { probeAts } from '../ats-probe';
import { getAiKeys, getSettings, getSourceKeys } from '../settings';
import { aiCrawlerTokens, bindingProviders, resolveAiEngine } from '../ai-engine';
import { getAiEngineEnv } from '../ai-runtime';
import { extractAtsToken } from '../text-utils';
import { checkPostingUrl, fetchPublicUrl, PublicUrlError } from '../jobs/posting-url';
import { bindingTokens, crawlDelayMs, OUR_TOKEN, parseRobots, robotsAllows } from '../robots';
import { looksLikeFeed } from '../fetchers/feed';
import { boardHints, declaredJobFeeds, linkedJobFeeds, looksLikeChallenge, wellKnownFeeds } from './scan';
import { MIN_WATCHABLE_CHARS, normalisePageText } from './page-hash';
import { nameFromUrl, type CompanyInput } from './parse-input';
import { boardMissReason } from './verdict';
import { t } from '../i18n/t';

/**
 * One pasted URL → what we can actually watch (TASKS §17 stage A, ADR 0036).
 *
 * The ladder, in the order the fixture proved useful (docs/company-watchlist.md):
 *
 * 1. **The URL is already a board.** `jobs.lever.co/acme` needs no page fetch.
 * 2. **The URL redirects to one.** deno.com/jobs lands on jobs.ashbyhq.com.
 * 3. **The page links to one.** Vercel, Netlify, Supabase, Linear and Sentry
 *    all put the board URL in their markup.
 * 4. **A declared feed whose own path names jobs**, then three well-known
 *    job-shaped paths.
 * 5. **Nothing machine-readable, but readable prose** — `changeWatch`: we
 *    cannot know the jobs, so we watch the page's text and say when it
 *    changes (stage C). A page with almost no text is `needsBrowser`
 *    instead: it draws its jobs with JavaScript, hashing its loading shell
 *    would report the shell, and the user pastes the page (TASKS N8).
 *    A redirect onto a board the vendor will not serve stays `watchOnly`.
 * 6. **Refused**, with the reason on screen: an ADR 0005 host, a private
 *    address, a robots.txt that says no, an HTTP error, a bot check, a
 *    careers URL that now sends you to the site's home page.
 *
 * Two invariants:
 *
 * - **A board URL is not a board.** Every `ats` verdict is confirmed by
 *   `probeAts` first. `jobs.ashbyhq.com/Deno` answers 200 while Ashby's
 *   public posting API 404s for that org — a URL match alone would have added
 *   a source that can never return a posting.
 * - **The budget is spent on the user's host, at add time only.** At most
 *   `MAX_HOST_REQUESTS` requests go to the site being resolved, and the
 *   ladder stops at the first rung that answers.
 */

/** Requests made against the pasted site. robots.txt is the first of them. */
export const MAX_HOST_REQUESTS = 5;

/** How many board links off one page are worth confirming with the vendor. */
const MAX_BOARD_PROBES = 3;

const FETCH_TIMEOUT_MS = 12_000;

export type Resolution =
  | { kind: 'ats'; atsType: AtsType; atsToken: string; jobs: number; via: string }
  /** `crawlDelayMs`: the site's own pacing for us, when the feed lives on the site whose robots.txt said so. */
  | { kind: 'feed'; url: string; items: number; via: string; crawlDelayMs: number | null }
  /** No board and no feed, but readable prose — the change watch can hash it. */
  | { kind: 'changeWatch'; url: string; chars: number; crawlDelayMs: number | null }
  /** Almost no text and nothing machine-readable: the page draws its jobs in the browser. */
  | { kind: 'needsBrowser'; url: string }
  | { kind: 'watchOnly'; reason: string }
  | { kind: 'refused'; reason: string };

export interface ResolvedCompany {
  input: CompanyInput;
  /** The name to create the row with: the user's, else the page's, else the host's. */
  name: string;
  /** Where the row's `careerUrl` points — the landed URL, so a redirect is kept. */
  careerUrl: string;
  resolution: Resolution;
  requests: number;
}

/** One HTTP answer, reduced to what the ladder reads. A network failure is a 0. */
export interface PageAnswer {
  status: number;
  /** The URL that actually answered, after redirects. */
  url: string;
  body: string;
  /** Why the public-address guard would not ask, in its own words: a name that resolves into the private range (#798). */
  guarded?: string;
}

/** The I/O the ladder needs, injected so the ladder itself is testable. */
export interface ResolveIo {
  get(url: string): Promise<PageAnswer>;
  probe(atsType: AtsType, atsToken: string): Promise<{ ok: boolean; jobsCount?: number; error?: string }>;
}

export interface ResolveOptions {
  /**
   * The vendor crawler tokens of the AI backends this install runs — the
   * robots.txt groups that bind us besides our own (ADR 0036). Read once per
   * run by the caller (`installAiTokens`), so every URL of one paste is
   * judged against the same engine list. Omitted falls back to every backend
   * this project supports — asking for less than we may, never more.
   */
  aiTokens?: readonly string[];
}

export async function resolveCompanyUrl(
  input: CompanyInput,
  io: ResolveIo,
  opts: ResolveOptions = {},
): Promise<ResolvedCompany> {
  const tokens = bindingTokens(opts.aiTokens);
  const base = { input, name: input.name ?? nameFromUrl(input.url), careerUrl: input.url };

  const checked = checkPostingUrl(input.url);
  if (!checked.ok) return { ...base, resolution: { kind: 'refused', reason: checked.error }, requests: 0 };
  const target = checked.url;

  // Rung 1: the pasted URL is already a board. No page fetch, no robots read —
  // we are about to call the vendor's own documented API, not crawl the site.
  const direct = extractAtsToken(target.toString());
  if (direct) {
    const confirmed = await confirmBoard(direct, target.toString(), io);
    if (confirmed) return { ...base, resolution: confirmed, requests: 0 };
    return { ...base, resolution: { kind: 'watchOnly', reason: boardMissReason(direct) }, requests: 0 };
  }

  let requests = 0;
  const robotsAnswer = await io.get(`${target.origin}/robots.txt`);
  if (robotsAnswer.guarded) return { ...base, resolution: { kind: 'refused', reason: robotsAnswer.guarded }, requests };
  requests++;
  const robots = robotsAllows(robotsAnswer.status, robotsAnswer.body, target.pathname, tokens);
  if (!robots.allowed) return { ...base, resolution: { kind: 'refused', reason: robots.reason }, requests };
  // The pacing the site asks of our own client, kept for the rows that will read this host (ADR 0035).
  const crawlDelay = robotsAnswer.status === 200 ? crawlDelayMs(parseRobots(robotsAnswer.body), OUR_TOKEN) : null;

  const page = await io.get(target.toString());
  requests++;
  if (page.status === 0) {
    return { ...base, resolution: { kind: 'refused', reason: page.guarded ?? t('watchlist.refused.noAnswer') }, requests };
  }
  if (page.status < 200 || page.status >= 300) {
    return {
      ...base,
      resolution: { kind: 'refused', reason: t('watchlist.refused.http', { status: page.status }) },
      requests,
    };
  }
  // A public host can redirect into the private range or onto a blocked one.
  const landed = checkPostingUrl(page.url);
  if (!landed.ok) return { ...base, resolution: { kind: 'refused', reason: landed.error }, requests };
  const named = { ...base, name: input.name ?? nameFromUrl(page.url), careerUrl: page.url };

  // Rung 2: the redirect landed on a board. A board URL whose public API does
  // not serve it is worth saying out loud rather than folding into "nothing
  // found" — measured on deno.com/jobs, which lands on a live Ashby board
  // whose posting API is switched off.
  let boardMiss: string | null = null;
  const redirected = extractAtsToken(page.url);
  if (redirected) {
    const confirmed = await confirmBoard(redirected, page.url, io);
    if (confirmed) return { ...named, resolution: confirmed, requests };
    boardMiss = boardMissReason(redirected);
  }

  // Rung 3: the page links to one. Confirmed with the vendor before it counts.
  for (const hint of boardHints(page.body).slice(0, MAX_BOARD_PROBES)) {
    const confirmed = await confirmBoard(hint, hint.url, io);
    if (confirmed) return { ...named, resolution: confirmed, requests };
  }

  // Rung 4: a feed. Declared first, then one the page links, then the job-shaped well-known paths, and
  // only ever a feed that carries entries — a valid empty one is not a source.
  // A feed the page links in plain sight comes before the guessed paths: it is the page's own word (#541).
  const feeds = [...declaredJobFeeds(page.body, page.url), ...linkedJobFeeds(page.body, page.url), ...wellKnownFeeds(page.url)];
  for (const url of [...new Set(feeds)]) {
    if (requests >= MAX_HOST_REQUESTS) break;
    // A declared href is content from the page we just fetched, so it is
    // untrusted input and goes through the same guard the pasted URL did —
    // `<link rel="alternate" href="http://169.254.169.254/…">` is a valid tag.
    const checkedFeed = checkPostingUrl(url);
    if (!checkedFeed.ok) continue;
    if (!robotsAllows(robotsAnswer.status, robotsAnswer.body, checkedFeed.url.pathname, tokens).allowed) continue;
    const answer = await io.get(url);
    requests++;
    // And again on whatever answered, for the same reason as the page above.
    if (answer.status !== 200 || !checkPostingUrl(answer.url).ok || !looksLikeFeed(answer.body)) continue;
    const items = countEntries(answer.body);
    if (items === 0) continue;
    const sameSite = new URL(url).origin === target.origin;
    return { ...named, resolution: { kind: 'feed', url, items, via: url, crawlDelayMs: sameSite ? crawlDelay : null }, requests };
  }

  // Rung 5. A bot check is reported as itself, because the answer to it is
  // different: nothing here will ever work, not even stage B's sitemap rung.
  if (looksLikeChallenge(page.body)) {
    return {
      ...named,
      resolution: { kind: 'refused', reason: t('watchlist.refused.botCheck') },
      requests,
    };
  }
  // Rung 5: nothing machine-readable. If the page has prose, the change watch
  // can tell the user when it moves — which is the honest offer, and all the
  // measurement supports (docs/company-watchlist.md §5-§6).
  if (boardMiss !== null) return { ...named, resolution: { kind: 'watchOnly', reason: boardMiss }, requests };
  // The careers page is gone and the site sends its visitors home (#639,
  // monobank.ua/vacancies): a home page changes with every banner, so a
  // watch on it would report promotions, and its text is no careers page.
  if (redirectedHome(target, new URL(page.url))) {
    return { ...named, resolution: { kind: 'refused', reason: t('watchlist.refused.homePage', { url: page.url }) }, requests };
  }
  const chars = normalisePageText(page.body).length;
  if (chars >= MIN_WATCHABLE_CHARS) {
    return { ...named, resolution: { kind: 'changeWatch', url: page.url, chars, crawlDelayMs: crawlDelay }, requests };
  }
  return { ...named, resolution: { kind: 'needsBrowser', url: page.url }, requests };
}


/** A site's front door in one language: `/en`, `/uk/`, `/pt-BR`, `/zh-hans`. */
const LANGUAGE_ROOT = /^\/[a-z]{2}(?:[-_][a-z]{2,4})?\/?$/i;

/** A host whose own front page is the careers page: careers.acme.com, jobs.acme.com. */
const CAREERS_HOST = /^(?:careers?|jobs?|join|hiring|talent|apply|work|vacanc(?:y|ies))\./i;

/** A front page: the root or a language's root, with no query that could name a page (`/?page_id=42`). */
const isFrontPage = (url: URL): boolean =>
  url.search === '' && (url.pathname === '/' || LANGUAGE_ROOT.test(url.pathname));

/**
 * The paste was a careers page — a path of its own, or a careers host's front
 * page — and the redirect landed on the site's front page (#639): the page is
 * gone and the site sends its visitors home. A move to another page
 * (`/careers` → `/company/jobs`) still passes, because no rule tells a renamed
 * careers path from an unrelated one; so does a careers host's own front page.
 */
export function redirectedHome(pasted: URL, landed: URL): boolean {
  if (!isFrontPage(landed) || CAREERS_HOST.test(landed.hostname)) return false;
  return !isFrontPage(pasted) || CAREERS_HOST.test(pasted.hostname);
}

/** `<item>` / `<entry>` count — the emptiness test, not a parse. */
function countEntries(xml: string): number {
  return (xml.match(/<item[\s>]|<entry[\s>]/gi) ?? []).length;
}

/** A URL match becomes an `ats` verdict only once the vendor confirms the token. */
async function confirmBoard(
  hit: { atsType: string; atsToken: string },
  via: string,
  io: ResolveIo,
): Promise<Extract<Resolution, { kind: 'ats' }> | null> {
  const atsType = hit.atsType as AtsType;
  const probe = await io.probe(atsType, hit.atsToken);
  if (!probe.ok) return null;
  return { kind: 'ats', atsType, atsToken: hit.atsToken, jobs: probe.jobsCount ?? 0, via };
}

/**
 * The crawler tokens of every engine that may read what this install fetches
 * (`ai-engine.ts:bindingProviders`).
 */
export async function installAiTokens(): Promise<string[]> {
  const [settings, keys] = await Promise.all([getSettings(), getAiKeys()]);
  const env = getAiEngineEnv(keys, settings.openAiBaseUrl);
  // A local OpenAI-compatible server is no vendor's crawler (ADR 0036 addendum 2026-09-28).
  return aiCrawlerTokens(bindingProviders(resolveAiEngine(settings.aiEngine, env), env.provider, env), env);
}

/**
 * The real I/O: every request goes through the project's guards and UA.
 *
 * The keyed sources' credentials are read once per run, not once per probe:
 * a paste of fifty URLs probes up to three boards each, and that was fifty
 * to a hundred and fifty round trips to Postgres for one unchanging row.
 */
export async function liveResolveIo(): Promise<ResolveIo> {
  const keys = await getSourceKeys();
  return {
    async get(url) {
      try {
        const resp = await fetchPublicUrl(url, { timeoutMs: FETCH_TIMEOUT_MS });
        return { status: resp.status, url: resp.url || url, body: await resp.text() };
      } catch (err) {
        // fetchWithRetry throws on every non-2xx; the status is the answer.
        if (err instanceof HttpError) return { status: err.status, url, body: err.body ?? '' };
        if (err instanceof PublicUrlError) return { status: 0, url, body: '', guarded: err.message };
        return { status: 0, url, body: '' };
      }
    },
    async probe(atsType, atsToken) {
      return probeAts(atsType, atsToken, { keys });
    },
  };
}
