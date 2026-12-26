/**
 * Pure source-health logic (ADR 0019). No I/O — the only import is the
 * HttpError class, so this file unit-tests without Prisma or the network.
 *
 * The error shapes below were measured against the live vendors on
 * 2026-08-30, not assumed: `fetchWithRetry` rewrites an aborted request
 * into a plain Error (so `err.name` is useless for timeouts), a dead
 * BambooHR slug arrives as a redirect refusal rather than a 404, and
 * Cloudflare answers 429 for a board that is perfectly alive.
 */
import { HttpError } from '../http';

export const FETCH_STATUSES = [
  'ok',
  'empty',
  'not_modified',
  'slug_gone',
  'auth',
  'rate_limit',
  'server',
  'network',
  'bad_payload',
  // A folder that holds more entries than a look lists (datasets/folder-io.ts): no folder of job files.
  'too_many',
  'unknown',
] as const;

export type FetchStatus = (typeof FETCH_STATUSES)[number];

/** Statuses that clear the streak. Everything else increments it. */
const HEALTHY: ReadonlySet<FetchStatus> = new Set<FetchStatus>(['ok', 'empty', 'not_modified']);

/** Three hourly ticks — see ADR 0019 for why the base rate allows this. */
export const QUIET_STREAK = 3;

/**
 * Days without a single posting before a reachable source counts as silent.
 * Unmeasured on purpose: `lastOkAt` has no history yet, so this is the
 * conservative end of the guess and is due a re-measure (ADR 0019).
 */
export const SILENT_DAYS = 14;

/**
 * Failed reads in a row before a source of `AUTO_OFF` is switched off: six
 * at Cerulean's four hours is a day of wrong answers (ADR 0067).
 */
export const AUTO_OFF_STREAK = 6;

/**
 * Sources that are switched off, not only reported, when they keep failing:
 * the opt-in ones, each with the failures that count. Cerulean on any wrong
 * answer (ADR 0067). LaraJobs only on an address that is gone: the board took
 * its public feed down between 2026-11-21 and 2026-12-26 and offers a
 * connection through an account instead, so asking every hour asks nobody;
 * an outage of a feed that exists is not that (ADR 0019 addendum). The rest
 * stay on and show as failing — switching a board off by ourselves would
 * hide it.
 */
const AUTO_OFF: ReadonlyMap<string, 'any' | readonly FetchStatus[]> = new Map<string, 'any' | readonly FetchStatus[]>([
  ['CERULEAN', 'any'],
  ['LARAJOBS_RSS', ['slug_gone']],
]);

const DAY_MS = 24 * 60 * 60 * 1000;

/** Transport-level failure codes Node surfaces on `TypeError.cause`. */
const NETWORK_CODES: ReadonlySet<string> = new Set([
  'ENOTFOUND',
  'ECONNREFUSED',
  'ECONNRESET',
  'ECONNABORTED',
  'ETIMEDOUT',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'EPIPE',
]);

function causeOf(err: unknown): { code?: string; message?: string } {
  const cause = (err as { cause?: unknown })?.cause;
  if (cause === null || typeof cause !== 'object') return {};
  const c = cause as { code?: unknown; message?: unknown };
  return {
    code: typeof c.code === 'string' ? c.code : undefined,
    message: typeof c.message === 'string' ? c.message : undefined,
  };
}

/**
 * A thrown value from `fetchOne` → a status. Never returns `ok` or `empty`:
 * those describe a successful fetch and come from the row count instead.
 */
/** A folder that is gone, that the system or the rules will not open, or whose files stopped fitting their mapping. */
const FOLDER_FAULT_STATUS: Record<string, FetchStatus> = {
  missing: 'slug_gone',
  'not-a-folder': 'slug_gone',
  refused: 'auth',
  'not-allowed': 'auth',
  unmapped: 'bad_payload',
  'too-many': 'too_many',
  // Its disk did not answer: unreachable, as a board whose server does not answer is.
  stalled: 'network',
};

export function classifyFetchError(err: unknown): FetchStatus {
  if (err instanceof HttpError) {
    // Not an error at all: fetchWithRetry throws on every non-2xx, and a 304
    // is the board saying its feed is byte-for-byte what we already read.
    if (err.status === 304) return 'not_modified';
    if (err.status === 404 || err.status === 410) return 'slug_gone';
    if (err.status === 401 || err.status === 403) return 'auth';
    if (err.status === 429) return 'rate_limit';
    if (err.status >= 500) return 'server';
    return 'unknown';
  }

  const name = (err as { name?: unknown })?.name;
  // A keyed source with nothing pasted yet (ADR 0034) — the fix is on the Sources tab.
  if (name === 'SourceKeyMissingError') return 'auth';
  // A folder source (ADR 0062), by what went wrong with the folder (datasets/folder-io.ts:FolderFault).
  if (name === 'FolderError') return FOLDER_FAULT_STATUS[String((err as { fault?: unknown }).fault)] ?? 'unknown';
  // A 200 carrying HTML instead of JSON dies in resp.json().
  if (name === 'SyntaxError' || name === 'ZodError') return 'bad_payload';

  const { code, message: causeMessage } = causeOf(err);
  // `redirect: 'error'` refusing a vendor's 302-to-marketing-page. Measured
  // on BambooHR, where that — not a 404 — is how a dead slug presents.
  if (causeMessage !== undefined && /unexpected redirect/i.test(causeMessage)) {
    return 'slug_gone';
  }
  if (code !== undefined && NETWORK_CODES.has(code)) return 'network';

  const message = (err as { message?: unknown })?.message;
  if (typeof message === 'string') {
    // fetchWithRetry's own rewrite of an AbortError.
    if (/timed out after \d+ms/.test(message)) return 'network';
    if (/schema invalid/i.test(message)) return 'bad_payload';
    // Any other transport failure undici reports as a bare "fetch failed".
    if (name === 'TypeError' && /fetch failed/i.test(message)) return 'network';
  }
  if (name === 'AbortError') return 'network';

  return 'unknown';
}

/** A successful fetch → a status, from the RAW pre-filter row count. */
export function classifyFetchCount(count: number): FetchStatus {
  return count > 0 ? 'ok' : 'empty';
}

/**
 * Whether this answer proves the source is still producing postings.
 *
 * A 304 says the feed is unchanged — which makes it as good as the last full
 * read, and no better. An unchanged EMPTY board (measured on Breezy: a
 * stable ETag over `[]`) must still age into "silent", or conditional
 * requests would quietly undo ADR 0019.
 */
export function advancesLastOk(status: FetchStatus, cachedCount: number | null): boolean {
  if (status === 'ok') return true;
  if (status === 'not_modified') return (cachedCount ?? 0) > 0;
  return false;
}

/** Anything but a successful fetch — `empty` is an answer, not a failure. */
export function isFailureStatus(status: FetchStatus): boolean {
  return !HEALTHY.has(status);
}

/**
 * The streak, inverted on purpose: `ok`, `empty` and `not_modified` reset,
 * EVERYTHING else increments — including `unknown`. A status added later
 * cannot fall out of the streak by omission; the worst it can do is be
 * counted.
 */
export function nextStreak(status: FetchStatus, current: number): number {
  if (!isFailureStatus(status)) return 0;
  return Math.max(0, current) + 1;
}

/**
 * What one attempt writes on its source's row. Every attempt stamps when it
 * read the source, a failed one too; `lastOkAt` moves only when the answer
 * proves the source still posts (`advancesLastOk`).
 */
export function healthUpdate(
  status: FetchStatus,
  streak: number,
  cachedCount: number | null,
  readAt: Date,
): { lastFetchStatus: FetchStatus; consecutiveFailures: number; lastFetchedAt: Date; lastOkAt?: Date } {
  return {
    lastFetchStatus: status,
    consecutiveFailures: nextStreak(status, streak),
    lastFetchedAt: readAt,
    ...(advancesLastOk(status, cachedCount) ? { lastOkAt: readAt } : {}),
  };
}

/**
 * The words of a failure that is a state of the user's own folder (ADR
 * 0062): gone, refused, not fitting its mapping. Each carries a sentence of
 * its own, so it is logged as that sentence, not as a stack trace. Null for
 * anything else.
 */
export function expectedFailure(err: unknown): string | null {
  const { name, message } = (err ?? {}) as { name?: unknown; message?: unknown };
  return name === 'FolderError' && typeof message === 'string' ? message : null;
}

/**
 * Sources that never yield a posting by design, so ageing them into "silent"
 * would be reporting the design as a fault. A change watch (ADR 0036) reports
 * that a page moved and stores no Job; a MANUAL, BROWSER_PAGE or IMPORT row is
 * not fetched at all; and a folder with no new file in it is the user not
 * having put one there, which is not a fault. Everything else has to earn
 * `lastOkAt` the ordinary way.
 */
function neverPosts(atsType: string | null | undefined): boolean {
  // Compared as strings on purpose: importing AtsType would pull the Prisma
  // client into a module whose whole point is that it unit-tests without one.
  return atsType === 'CAREER_PAGE' || atsType === 'MANUAL' || atsType === 'BROWSER_PAGE' || atsType === 'IMPORT' || atsType === 'FOLDER';
}

export interface SourceHealth {
  lastFetchStatus: string | null;
  consecutiveFailures: number;
  lastOkAt: Date | null;
  createdAt: Date;
  /** Read by `isSilent` only — a source that never posts cannot go quiet. */
  atsType?: string | null;
}

/** Loud breakage: the source is throwing and has been for QUIET_STREAK ticks. */
export function isFailing(h: SourceHealth): boolean {
  return h.consecutiveFailures >= QUIET_STREAK;
}

/**
 * Quiet breakage: reachable, but it has produced no posting for SILENT_DAYS.
 * This is the only signal that catches a SmartRecruiters slug that will
 * never resolve, or a vendor that silently started answering `[]`.
 * A source we have never fetched is not silent — it is unknown.
 */
export function isSilent(h: SourceHealth, now: Date): boolean {
  if (h.lastFetchStatus === null || isFailing(h)) return false;
  // A change watch answers `empty` every time it succeeds, so `lastOkAt` never
  // advances for it. Without this, every one of them would show as silent
  // fourteen days after it was added, forever.
  if (neverPosts(h.atsType)) return false;
  const since = h.lastOkAt ?? h.createdAt;
  return now.getTime() - since.getTime() >= SILENT_DAYS * DAY_MS;
}

/**
 * Whether this failed read is the one that switches the source off. A
 * `network` failure never is: a laptop that was offline for a day says
 * nothing about the vendor.
 */
export function switchesOff(atsType: string, status: FetchStatus, streak: number): boolean {
  return streak >= AUTO_OFF_STREAK && status !== 'network' && countsTowardOff(atsType, status);
}

function countsTowardOff(atsType: string, status: string | null): boolean {
  const counted = AUTO_OFF.get(atsType);
  return counted === 'any' || (counted !== undefined && counted.some((s) => s === status));
}

/** An inactive row that `switchesOff` took down, as far as its health columns can say. */
export function wasSwitchedOff(h: Pick<SourceHealth, 'consecutiveFailures' | 'atsType' | 'lastFetchStatus'>): boolean {
  return h.consecutiveFailures >= AUTO_OFF_STREAK && countsTowardOff(h.atsType ?? '', h.lastFetchStatus);
}

/** `off` is a row `switchesOff` took down; `quietReason` never returns it — the page asks `wasSwitchedOff`. */
export type QuietReason = 'failing' | 'silent' | 'off';

export function quietReason(h: SourceHealth, now: Date): QuietReason | null {
  if (isFailing(h)) return 'failing';
  if (isSilent(h, now)) return 'silent';
  return null;
}

export type HealthTone = 'good' | 'idle' | 'bad' | 'warn' | 'none';

/** The same statuses in a folder's words: there is no board, slug or payload to speak of. */
const FOLDER_STATUS: Record<string, { label: string; tone: HealthTone }> = {
  empty: { label: 'Nothing new', tone: 'idle' },
  slug_gone: { label: 'Folder not found', tone: 'bad' },
  auth: { label: 'Not allowed to read', tone: 'bad' },
  bad_payload: { label: 'Files do not fit the mapping', tone: 'bad' },
};

/** Display label + tone for the `/companies` status dot. */
export function describeStatus(status: string | null, atsType?: string): {
  label: string;
  tone: HealthTone;
} {
  const folder = atsType === 'FOLDER' && status !== null ? FOLDER_STATUS[status] : undefined;
  if (folder) return folder;
  switch (status) {
    case 'ok':
      return { label: 'OK', tone: 'good' };
    case 'empty':
      return { label: 'No postings', tone: 'idle' };
    case 'not_modified':
      return { label: 'Unchanged', tone: 'good' };
    case 'slug_gone':
      return { label: 'Slug not found', tone: 'bad' };
    case 'auth':
      return { label: 'Board is gated', tone: 'bad' };
    case 'bad_payload':
      return { label: 'Unreadable payload', tone: 'bad' };
    case 'too_many':
      return { label: 'Too many entries in the folder', tone: 'bad' };
    case 'rate_limit':
      return { label: 'Rate-limited', tone: 'warn' };
    case 'server':
      return { label: 'Vendor error', tone: 'warn' };
    case 'network':
      return { label: 'Unreachable', tone: 'warn' };
    case 'unknown':
      return { label: 'Unknown error', tone: 'warn' };
    default:
      return { label: 'Not fetched yet', tone: 'none' };
  }
}
