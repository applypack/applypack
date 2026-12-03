import { prisma } from './db';
import { fetchWithRetry, HttpError } from './http';
import { setListedHosts } from './link-safety';
import { LINK_LIST_URL, MAX_LIST_BYTES, MIN_HOSTS, parseHostList } from './link-list';
import { logger } from './logger';
import { getSettings } from './settings';

/*
 * The optional list of known phishing hosts (ADR 0069): one conditional
 * request a week from the cleanup job and one when the switch is turned on.
 * Off by default — it is a request to somebody, and a local-first tool asks
 * before it makes one. Nothing of the user's is sent: the list comes down
 * whole and every link is compared with it here.
 */

const ROW_ID = 1;
/** How long a process trusts its copy before it reads the table again (gotcha 9: the worker and the dashboard each hold one). */
const TTL_MS = 60 * 60 * 1000;

export interface LinkListState {
  count: number;
  fetchedAt: Date;
  checkedAt: Date;
}

export type RefreshOutcome = 'off' | 'updated' | 'unchanged' | 'failed';

/** Asks the mirror whether the list changed and stores the new one. A failure keeps the list in place. */
export async function refreshLinkList(now = new Date()): Promise<RefreshOutcome> {
  if (!(await getSettings()).linkList) return 'off';
  const row = await prisma.linkList.findUnique({ where: { id: ROW_ID }, select: { etag: true, lastModified: true } });
  const headers: Record<string, string> = {};
  if (row?.etag) headers['If-None-Match'] = row.etag;
  if (row?.lastModified) headers['If-Modified-Since'] = row.lastModified;
  // Node's fetch would add `no-cache` to a request with a validator, and the server then never answers 304 (gotcha 15).
  if (Object.keys(headers).length > 0) headers['Cache-Control'] = 'max-age=0';
  try {
    // A redirect is refused: the list is read from the address named here or not at all.
    const resp = await fetchWithRetry(LINK_LIST_URL, { timeoutMs: 30_000, init: { headers, redirect: 'error' } });
    const declared = Number(resp.headers.get('content-length') ?? 0);
    if (declared > MAX_LIST_BYTES) throw new Error(`the list is ${declared} bytes, over the ceiling`);
    const text = await resp.text();
    if (text.length > MAX_LIST_BYTES) throw new Error(`the list is ${text.length} characters, over the ceiling`);
    const hosts = parseHostList(text);
    if (hosts.length < MIN_HOSTS) throw new Error(`the list names ${hosts.length} hosts, too few to be the list`);
    const data = {
      hosts: hosts.join('\n'),
      count: hosts.length,
      fetchedAt: now,
      checkedAt: now,
      etag: resp.headers.get('etag'),
      lastModified: resp.headers.get('last-modified'),
    };
    await prisma.linkList.upsert({ where: { id: ROW_ID }, update: data, create: { id: ROW_ID, ...data } });
    forgetKnownHosts();
    logger.info({ hosts: hosts.length }, 'link-list: updated');
    return 'updated';
  } catch (err) {
    if (err instanceof HttpError && err.status === 304) {
      await prisma.linkList.update({ where: { id: ROW_ID }, data: { checkedAt: now } });
      return 'unchanged';
    }
    logger.warn({ err }, 'link-list: the list could not be read; the one in place is kept');
    return 'failed';
  }
}

/** Switched off: the list goes with the switch, here and in this process's memory. */
export async function dropLinkList(): Promise<void> {
  await prisma.linkList.deleteMany({});
  forgetKnownHosts();
}

export async function linkListState(): Promise<LinkListState | null> {
  return prisma.linkList.findUnique({ where: { id: ROW_ID }, select: { count: true, fetchedAt: true, checkedAt: true } });
}

let loadedAt = 0;

/**
 * Puts the stored list where `link-safety.ts` reads it, at most once an hour
 * per process. With the switch off, or a database that cannot answer, no host
 * is listed and the built-in rules still stand.
 */
export async function ensureKnownHosts(now = Date.now()): Promise<void> {
  if (loadedAt !== 0 && now - loadedAt < TTL_MS) return;
  try {
    const on = (await getSettings()).linkList;
    const row = on ? await prisma.linkList.findUnique({ where: { id: ROW_ID }, select: { hosts: true } }) : null;
    setListedHosts(new Set(row ? row.hosts.split('\n') : []));
    loadedAt = now;
  } catch (err) {
    logger.warn({ err }, 'link-list: the stored list could not be read');
  }
}

/** The switch or the list just changed: read it again on the next request or run. */
export function forgetKnownHosts(): void {
  loadedAt = 0;
}
