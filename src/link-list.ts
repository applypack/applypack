/*
 * The optional list of known phishing hosts (ADR 0069): what is downloaded,
 * from where, and how its text is read. Pure — the request and the table are
 * `link-list-store.ts`.
 *
 * The list is phishing-filter by the malware-filter project (CC BY-SA 4.0,
 * built from OpenPhish, PhishTank and ipthreat). Each install fetches it from
 * the project's own mirror; ApplyPack neither bundles nor re-hosts it.
 */

export const LINK_LIST_URL = 'https://malware-filter.gitlab.io/malware-filter/phishing-filter-domains.txt';
export const LINK_LIST_NAME = 'phishing-filter';
export const LINK_LIST_HOME = 'https://gitlab.com/malware-filter/phishing-filter';

/** The list is about 0.5 MB; ten times that is not this list any more. */
export const MAX_LIST_BYTES = 5_000_000;
const MAX_HOSTS = 200_000;
/** Fewer than this is a broken download, not a quiet week: the list in place is kept. */
export const MIN_HOSTS = 1_000;

const HOST = /^(?=.{4,253}$)(?:[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?\.)+[a-z0-9-]{2,63}$/;

/**
 * The hosts a downloaded list names: one a line, comments and anything that
 * is not a host name left out, lowercased, each once. A line is never read
 * as anything but a name to compare with.
 */
export function parseHostList(text: string): string[] {
  const hosts = new Set<string>();
  for (const raw of text.split('\n')) {
    const line = raw.trim().toLowerCase();
    if (line === '' || line.startsWith('#') || line.startsWith('!')) continue;
    if (HOST.test(line)) hosts.add(line);
    if (hosts.size >= MAX_HOSTS) break;
  }
  return [...hosts];
}
