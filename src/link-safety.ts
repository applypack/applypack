import { domainToUnicode } from 'node:url';

/*
 * Links that deceive by construction (ADR 0068). Pure — no DB, no HTTP: every
 * rule reads the address alone, and each is true by definition rather than
 * tuned, as the apply-link flags are (ADR 0023). A site that merely looks
 * shady is not judged here. The one thing beyond the address is `listed`: a
 * host on the public list the user chose to download (ADR 0069), empty
 * until they do.
 *
 * `web/format.ts:safeHref` asks this before any outside address becomes a
 * link in a page or a message, so a dangerous one is never one click away.
 */

const LINK_DANGERS = ['credentials', 'ipHost', 'mixedScript', 'lookalike', 'executable', 'listed'] as const;
export type LinkDanger = (typeof LINK_DANGERS)[number];

/**
 * Sites whose name in front of somebody else's domain is the trick itself
 * (`boards.greenhouse.io.apply-now.example`): the application vendors
 * ApplyPack reads, and the sign-ins a job seeker is most often asked for.
 */
const IMITATED_SITES: readonly string[] = [
  'greenhouse.io',
  'lever.co',
  'ashbyhq.com',
  'workable.com',
  'smartrecruiters.com',
  'recruitee.com',
  'breezy.hr',
  'bamboohr.com',
  'pinpointhq.com',
  'rippling.com',
  'personio.com',
  'personio.de',
  'teamtailor.com',
  'myworkdayjobs.com',
  'workday.com',
  'linkedin.com',
  'indeed.com',
  'glassdoor.com',
  'google.com',
  'microsoft.com',
  'apple.com',
  'github.com',
  'paypal.com',
];

/**
 * What a page of a posting never ends in: a program the click would download.
 * `.com` and `.js` are left out on purpose: `/company/acme.com` and
 * `/careers/node.js` are ordinary pages.
 */
const PROGRAM_FILE = /\.(?:exe|scr|bat|cmd|msi|msix|apk|dmg|pkg|jar|vbs|jse|wsf|ps1|lnk|hta|iso)$/i;

const IPV4 = /^\d{1,3}(?:\.\d{1,3}){3}$/;
const LATIN = /\p{Script=Latin}/u;
const CYRILLIC_OR_GREEK = /[\p{Script=Cyrillic}\p{Script=Greek}]/u;
/** Cyrillic letters drawn exactly as Latin ones: a label made of these alone reads as a Latin word. */
const LATIN_TWINS = /^[асеорхуіјѕһԁԛԝӏ\d-]+$/u;
const ASCII_LABEL = /^[a-z0-9-]+$/;

/**
 * Hosts a public list names as phishing sites (ADR 0069). Empty unless the
 * user turned the list on: `link-list-store.ts:ensureKnownHosts` fills it,
 * once an hour per process. Matched whole, never by the domain above — the
 * list is full of single pages on shared platforms (`x.github.io`).
 */
let listed: ReadonlySet<string> = new Set();

export function setListedHosts(hosts: ReadonlySet<string>): void {
  listed = hosts;
}

function imitates(host: string): boolean {
  return IMITATED_SITES.some((site) => {
    if (host === site || host.endsWith(`.${site}`)) return false;
    const at = host.startsWith(`${site}.`) ? 0 : host.indexOf(`.${site}.`) + 1;
    if (at === 0 && !host.startsWith(`${site}.`)) return false;
    // `google.com.ua` is Google's own: one country code after the name is how a site is localised.
    const rest = host.slice(at + site.length + 1);
    return !/^[a-z]{2}$/.test(rest);
  });
}

function disguisedName(host: string): boolean {
  const labels = (domainToUnicode(host) || host).split('.');
  const asciiTld = ASCII_LABEL.test(labels[labels.length - 1] ?? '');
  return labels.some((label) => {
    if (ASCII_LABEL.test(label)) return false;
    if (LATIN.test(label) && CYRILLIC_OR_GREEK.test(label)) return true;
    return asciiTld && label.length > 1 && LATIN_TWINS.test(label) && /\p{Script=Cyrillic}/u.test(label);
  });
}

/**
 * Why an http(s) address must not be offered as a link, or null. An address
 * that does not parse, or is not http(s), is not judged: it is no link at
 * all already.
 */
export function linkDanger(url: string): LinkDanger | null {
  let parsed: URL;
  try {
    parsed = new URL(url.trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  // `https://greenhouse.io@evil.example/` opens evil.example: the part before the @ is a name to sign in with.
  if (parsed.username !== '' || parsed.password !== '') return 'credentials';
  const host = parsed.hostname.toLowerCase().replace(/\.+$/, '');
  if (IPV4.test(host) || host.startsWith('[') || host === 'localhost' || host.endsWith('.localhost')) return 'ipHost';
  if (disguisedName(host)) return 'mixedScript';
  if (imitates(host)) return 'lookalike';
  if (listed.has(host) || listed.has(host.replace(/^www\./, ''))) return 'listed';
  let path = parsed.pathname;
  try {
    path = decodeURIComponent(path);
  } catch {
    // A path that does not decode is read as it is written.
  }
  return PROGRAM_FILE.test(path) ? 'executable' : null;
}
