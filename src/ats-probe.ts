import { AtsType } from '@prisma/client';
import { fetchWithRetry, HttpError } from './http';
import { t } from './i18n/t';
import { fetchPublicUrl, PublicUrlError } from './jobs/posting-url';
import { douFeedUrl } from './fetchers/dou';
import { djinniFeedUrl } from './fetchers/djinni';
import { jobTechProbeUrl, parseJobTechTotal } from './fetchers/jobtech';
import { isPersonioFeed, parsePersonioXml, personioFeedUrl, personioSlug } from './fetchers/personio';
import { teamtailorFeedUrl, teamtailorHost } from './fetchers/teamtailor';
import { adzunaCount, adzunaMarket, adzunaSearchUrl, fetchAdzunaJson } from './fetchers/adzuna';
import { feedUrl, looksLikeFeed } from './fetchers/feed';
import { careerPageUrl } from './fetchers/career-page';
import { looksLikeChallenge } from './watchlist/scan';
import { bindingTokens, robotsAllows } from './robots';
import { MIN_WATCHABLE_CHARS, normalisePageText } from './watchlist/page-hash';
import { franceTravailProbeCount } from './fetchers/francetravail';
import { fetchLeverList } from './fetchers/lever';
import type { FranceTravailCredentials } from './fetchers/francetravail-auth';
import { resolveSourceKeys, type SourceKeys } from './source-keys';

export interface ProbeResult {
  ok: boolean;
  jobsCount?: number;
  error?: string;
  /** The vendor's HTTP status when it answered with an error — a code to test, where `error` is words in the reader's language. */
  status?: number;
}

/** One robots.txt answer, reduced to what `robotsAllows` reads. */
export interface RobotsAnswer {
  status: number;
  body: string;
}

export interface ProbeOptions {
  keys?: SourceKeys;
  /**
   * The crawler tokens that bind this install besides our own (ADR 0036).
   * The caller reads them once with `installAiTokens`, exactly as the
   * watchlist ladder does, so one paste is judged against one engine list.
   * Omitted falls back to every backend this project supports — asking for
   * less than we may, never more.
   */
  aiTokens?: readonly string[];
  /** Injected so the refusal is testable without a network; throws as `fetchPublicUrl` does. */
  fetchRobots?: (url: string) => Promise<RobotsAnswer>;
}

/**
 * robots.txt, for the two probes that fetch a company's own site.
 *
 * Every other case calls a vendor's documented API, which needs no read; the
 * ladder in `watchlist/resolve.ts` skips it there for the same reason. But
 * `FEED` and `CAREER_PAGE` fetch the host the user pasted, and ADR 0005's
 * addendum makes robots binding on every such request — the ladder read it
 * and this path did not, so the same URL was refused in one door and saved
 * in the other.
 *
 * The ladder's job-feed path rule is deliberately NOT applied here. It exists
 * to sort GUESSED feeds, where a false refusal costs nothing; measured
 * against the feeds this project already reads, it refuses all of them —
 * WeWorkRemotely's `/categories/remote-programming-jobs.rss`, LaraJobs'
 * `/feed`, DOU's `/vacancies/feeds/`, RemoteOK's `/remote-jobs.rss`. A URL
 * the user typed is not a guess.
 */
export async function robotsRefusal(
  url: string,
  opts: ProbeOptions,
): Promise<string | null> {
  const origin = new URL(url);
  let answer: RobotsAnswer;
  try {
    answer = await (opts.fetchRobots ?? liveRobotsRead)(`${origin.origin}/robots.txt`);
  } catch (err) {
    // The name resolves into the private range: nothing was asked, and the guard's own sentence says so (#798).
    if (err instanceof PublicUrlError) return err.message;
    // fetchWithRetry throws on every non-2xx; the status is the answer.
    answer = err instanceof HttpError ? { status: err.status, body: err.body ?? '' } : { status: 0, body: '' };
  }
  const verdict = robotsAllows(answer.status, answer.body, origin.pathname, bindingTokens(opts.aiTokens));
  return verdict.allowed ? null : verdict.reason;
}

async function liveRobotsRead(url: string): Promise<RobotsAnswer> {
  const resp = await fetchPublicUrl(url, { timeoutMs: 8_000 });
  return { status: resp.status, body: await resp.text() };
}

/**
 * Lightweight liveness check: hit the public ATS endpoint for a given
 * (atsType, atsToken) pair and report whether it returns 200 + a non-empty
 * JSON shape. Used by the manual add-company form so users get instant
 * "no, that token is wrong" feedback.
 *
 * Aggregator types (LARAJOBS_RSS, REMOTEOK, REMOTIVE, ARBEITNOW, HN_HIRING)
 * are synthetic single-source feeds — there is no per-company endpoint to
 * probe, so we return a clear "no probe available" error.
 */
export async function probeAts(
  atsType: AtsType,
  atsToken: string,
  opts: ProbeOptions = {},
): Promise<ProbeResult> {
  const trimmed = atsToken.trim();
  if (trimmed.length === 0) {
    return { ok: false, error: t('probe.emptyToken') };
  }

  try {
    let resp;
    switch (atsType) {
      case AtsType.GREENHOUSE:
        resp = await fetchWithRetry(
          `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(trimmed)}/jobs`,
          { timeoutMs: 8_000 },
        );
        break;
      case AtsType.LEVER:
        // The whole list: Lever states no total, and `limit=1` made every board "1 job" (#663).
        resp = (await fetchLeverList(trimmed, () => ({ timeoutMs: 8_000 }))).resp;
        break;
      case AtsType.ASHBY:
        resp = await fetchWithRetry(
          `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(trimmed)}`,
          { timeoutMs: 8_000 },
        );
        break;
      case AtsType.WORKABLE:
        resp = await fetchWithRetry(
          `https://apply.workable.com/api/v3/accounts/${encodeURIComponent(trimmed)}/jobs`,
          {
            timeoutMs: 8_000,
            init: {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                query: '',
                workplace: [],
                department: [],
              }),
            },
          },
        );
        break;
      case AtsType.RECRUITEE:
        resp = await fetchWithRetry(
          `https://${encodeURIComponent(trimmed)}.recruitee.com/api/offers/`,
          { timeoutMs: 8_000 },
        );
        break;
      case AtsType.BREEZY:
        resp = await fetchWithRetry(
          `https://${encodeURIComponent(trimmed)}.breezy.hr/json`,
          { timeoutMs: 8_000 },
        );
        break;
      case AtsType.RIPPLING:
        resp = await fetchWithRetry(
          `https://api.rippling.com/platform/api/ats/v1/board/${encodeURIComponent(trimmed)}/jobs`,
          { timeoutMs: 8_000 },
        );
        break;
      case AtsType.PINPOINT:
        resp = await fetchWithRetry(
          `https://${encodeURIComponent(trimmed)}.pinpointhq.com/postings.json`,
          { timeoutMs: 8_000 },
        );
        break;
      case AtsType.BAMBOOHR:
        // An unknown slug 302s to the marketing site — fail instead.
        resp = await fetchWithRetry(
          `https://${encodeURIComponent(trimmed)}.bamboohr.com/careers/list`,
          { timeoutMs: 8_000, init: { redirect: 'error' } },
        );
        break;
      case AtsType.DOU: {
        // The token is a feed query, not a slug: an unknown category answers
        // an EMPTY channel (verified 2026-09-03), so "no items" is the failure.
        const feed = await fetchWithRetry(douFeedUrl(trimmed), { timeoutMs: 8_000 });
        const items = ((await feed.text()).match(/<item>/g) ?? []).length;
        return items > 0
          ? { ok: true, jobsCount: items }
          : { ok: false, error: t('probe.dou.empty') };
      }
      case AtsType.DJINNI: {
        // An unknown primary_keyword answers the whole bare feed (verified
        // 2026-09-03): the keyword must appear among the items' categories.
        const feed = await fetchWithRetry(djinniFeedUrl(trimmed), { timeoutMs: 8_000 });
        const xml = await feed.text();
        const keyword = new URLSearchParams(trimmed.replace(/^\?/, '')).get('primary_keyword');
        const itemXml = xml.slice(xml.indexOf('<item>'));
        const items = (itemXml.match(/<item>/g) ?? []).length;
        const matching = keyword
          ? (itemXml.match(/<category>([^<]*)<\/category>/g) ?? []).filter((c) => c.toLowerCase() === `<category>${keyword.toLowerCase()}</category>`).length
          : items;
        return matching > 0
          ? { ok: true, jobsCount: matching }
          : { ok: false, error: keyword ? t('probe.djinni.unknownKeyword', { keyword }) : t('probe.djinni.empty') };
      }
      case AtsType.PERSONIO: {
        // An unknown slug is a 307 to personio.com (verified 2026-09-03);
        // the fetch refuses redirects, so it surfaces here as a thrown error.
        let slug: string;
        try {
          slug = personioSlug(trimmed);
        } catch (err) {
          return { ok: false, error: err instanceof Error ? err.message : t('probe.personio.invalid') };
        }
        let xml: string;
        try {
          const feed = await fetchWithRetry(personioFeedUrl(slug), { timeoutMs: 8_000, init: { redirect: 'error' } });
          xml = await feed.text();
        } catch {
          return { ok: false, error: t('probe.personio.noFeed', { slug }) };
        }
        if (!isPersonioFeed(xml)) return { ok: false, error: t('probe.personio.notFeed', { slug }) };
        return { ok: true, jobsCount: parsePersonioXml(xml).length };
      }
      case AtsType.TEAMTAILOR: {
        // An unknown slug is a plain 404 (verified 2026-09-03); a custom
        // career domain is the user's own token and must be a public host.
        let host: string;
        try {
          host = teamtailorHost(trimmed);
        } catch (err) {
          return { ok: false, error: err instanceof Error ? err.message : t('probe.teamtailor.invalid') };
        }
        // The same guard the hourly read goes through: the name resolved, every redirect hop checked.
        const feed = await fetchPublicUrl(teamtailorFeedUrl(host), { timeoutMs: 8_000 });
        const xml = await feed.text();
        if (!/<rss[\s>]/i.test(xml)) return { ok: false, error: t('probe.teamtailor.notFeed', { host }) };
        return { ok: true, jobsCount: (xml.match(/<item>/g) ?? []).length };
      }
      case AtsType.ADZUNA: {
        // One call with the user's own keys (ADR 0034); without them the
        // answer is the Sources tab, not a request.
        let code: string;
        try {
          code = adzunaMarket(trimmed).code;
        } catch (err) {
          return { ok: false, error: err instanceof Error ? err.message : t('probe.adzuna.notMarket') };
        }
        const creds = resolveSourceKeys('ADZUNA', opts.keys ?? {});
        if (!creds) return { ok: false, error: t('probe.adzuna.noKeys') };
        const raw = await fetchAdzunaJson(adzunaSearchUrl(code, creds as { app_id: string; app_key: string }, 1), creds);
        const count = adzunaCount(raw);
        return count === null
          ? { ok: false, error: t('probe.adzuna.notResult') }
          : { ok: true, jobsCount: count };
      }
      case AtsType.FRANCETRAVAIL: {
        // A token, then one empty-range search: the total rides in Content-Range (ADR 0034).
        const creds = resolveSourceKeys('FRANCETRAVAIL', opts.keys ?? {});
        if (!creds) return { ok: false, error: t('probe.franceTravail.noKeys') };
        const count = await franceTravailProbeCount(trimmed, creds as unknown as FranceTravailCredentials);
        return count === null
          ? { ok: false, error: t('probe.franceTravail.notResult') }
          : count > 0
            ? { ok: true, jobsCount: count }
            : { ok: false, error: t('probe.franceTravail.empty') };
      }
      case AtsType.JOBTECH: {
        // An unknown taxonomy code or a hopeless query answers 200 with
        // total 0 (verified 2026-09-03), so the count is the check.
        const answer = await fetchWithRetry(jobTechProbeUrl(trimmed), { timeoutMs: 8_000 });
        const total = parseJobTechTotal(await answer.json());
        return total > 0
          ? { ok: true, jobsCount: total }
          : { ok: false, error: t('probe.jobtech.empty') };
      }
      case AtsType.FEED: {
        // The token is the feed URL, so the probe is the fetch the tick will
        // make. An item-less feed fails here on purpose: WordPress answers a
        // well-formed, empty RSS at any `/<x>/feed` (measured on
        // automattic.com), and adding that is adding a source that can never
        // produce a posting.
        let url: string;
        try {
          url = feedUrl(trimmed);
        } catch (err) {
          return { ok: false, error: err instanceof Error ? err.message.replace(/^feed: /, '') : t('probe.feed.invalid') };
        }
        const refused = await robotsRefusal(url, opts);
        if (refused) return { ok: false, error: refused };
        const answer = await fetchPublicUrl(url, { timeoutMs: 8_000 });
        const xml = await answer.text();
        if (!looksLikeFeed(xml)) return { ok: false, error: t('probe.feed.notFeed') };
        const items = (xml.match(/<item[\s>]|<entry[\s>]/gi) ?? []).length;
        return items > 0
          ? { ok: true, jobsCount: items }
          : { ok: false, error: t('probe.feed.empty') };
      }
      case AtsType.CAREER_PAGE: {
        // There is no board to count. The check is that the page is reachable
        // and has readable prose to hash — a bot check or an empty shell
        // would make a change watch that reports the interstitial, not the
        // careers page (ADR 0036).
        let url: string;
        try {
          url = careerPageUrl(trimmed);
        } catch (err) {
          return { ok: false, error: err instanceof Error ? err.message.replace(/^career-page: /, '') : t('probe.page.invalid') };
        }
        const refused = await robotsRefusal(url, opts);
        if (refused) return { ok: false, error: refused };
        const answer = await fetchPublicUrl(url, { timeoutMs: 8_000 });
        const html = await answer.text();
        if (looksLikeChallenge(html)) {
          return { ok: false, error: t('probe.page.botCheck') };
        }
        const text = normalisePageText(html);
        return text.length >= MIN_WATCHABLE_CHARS
          ? { ok: true, jobsCount: 0 }
          : { ok: false, error: t('probe.page.noText') };
      }
      case AtsType.SMARTRECRUITERS:
        resp = await fetchWithRetry(
          `https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(trimmed)}/postings?limit=1`,
          { timeoutMs: 8_000 },
        );
        break;
      default:
        return {
          ok: false,
          error: t('probe.aggregator', { atsType }),
        };
    }
    const data: unknown = await resp.json();
    const jobsCount = countJobs(data);
    return { ok: true, jobsCount };
  } catch (err) {
    if (err instanceof HttpError) {
      return { ok: false, error: describeHttpFailure(err.status, atsType, trimmed), status: err.status };
    }
    return {
      ok: false,
      error: err instanceof Error ? err.message : t('probe.unknownError'),
    };
  }
}

/**
 * A failed probe that proves the token dead: the vendor looked it up and
 * refused it (a 4xx). A rate limit (429) says nothing about the token. Read
 * off the status, never off the words, which follow the reader's language.
 */
export function isDeadToken(status: number | undefined): boolean {
  return status !== undefined && status >= 400 && status < 500 && status !== 429;
}

/**
 * A failed probe is only evidence about the token when the vendor actually
 * looked it up. Rate limiting and outages say nothing about the slug, and
 * reporting them as "invalid token" sends the user chasing the wrong thing.
 */
function describeHttpFailure(
  status: number,
  atsType: AtsType,
  atsToken: string,
): string {
  if (status === 429) {
    return t('probe.http.rateLimited', { atsType });
  }
  if (status >= 500) {
    return t('probe.http.vendorTrouble', { atsType, status });
  }
  return t('probe.http.invalidToken', { atsType, status, token: atsToken });
}

/**
 * How many postings a board's answer says it has. A board that answers a
 * page at a time states its total, and the total wins over the page: the
 * probe asks SmartRecruiters for one posting, and Workable sends a page with
 * the board's `total` beside it (#663).
 */
export function countJobs(payload: unknown): number {
  if (Array.isArray(payload)) return payload.length;
  if (payload && typeof payload === 'object') {
    const obj = payload as Record<string, unknown>;
    // SmartRecruiters
    if (typeof obj.totalFound === 'number') return obj.totalFound;
    // Workable
    if (typeof obj.total === 'number') return obj.total;
    if (Array.isArray(obj.jobs)) return obj.jobs.length;
    // Recruitee
    if (Array.isArray(obj.offers)) return obj.offers.length;
    // BambooHR / Pinpoint
    if (Array.isArray(obj.result)) return obj.result.length;
    if (Array.isArray(obj.data)) return obj.data.length;
    if (Array.isArray(obj.results)) return obj.results.length;
    if (Array.isArray(obj.content)) return obj.content.length;
  }
  return 0;
}
