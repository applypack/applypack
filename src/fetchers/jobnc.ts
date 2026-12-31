import { decodeHtmlEntities, fetchWithRetry, stripHtml } from '../http';
import { conditionalHeaders, rememberResponse } from './conditional';
import { cleanEmployer } from '../employer';
import type { NormalizedJob } from '../types';

/**
 * job.nc — the job board of New Caledonia. Its listing at /offres is a
 * server-rendered Drupal table, newest first, ten offers a page. Each row
 * carries the offer's title and link, the company that posted it ("Posté
 * par"), the place ("Lieu"), the date (ISO in the time element's `content`)
 * and the contract type. The teaser under the title is all the listing says
 * about the work, so it is the description.
 *
 * One request a tick, the first page only: the newest ten. robots.txt allows
 * /offres and asks for a Crawl-delay of 10 seconds, so the offer pages are
 * not read — one listing request an hour needs no wait between requests.
 */
const LISTING_URL = 'https://www.job.nc/offres';
const SITE_ORIGIN = 'https://www.job.nc';
const TIMEOUT_MS = 15_000;

export interface JobNcRow {
  /** The offer's path segment under /offres — its identity on the site. */
  slug: string;
  title: string;
  teaser: string;
  company: string | null;
  place: string | null;
  contract: string | null;
  /** The posting time as the site states it (ISO 8601, with its zone). */
  postedIso: string | null;
}

const ROW = /<tr\b[^>]*>([\s\S]*?)<\/tr>/g;
const TITLE_LINK = /<a\b[^>]*href="\/offres\/([^"?#/]+)"[^>]*>([\s\S]*?)<\/a>/;
const TITLE_STRONG = /<strong>[\s\S]*?<\/strong>/;
const COMPANY_LINE = /Post[ée] par\s*:\s*<\/strong>\s*([\s\S]*?)<br/i;
const PLACE_LINE = /Lieu\s*:\s*<\/strong>\s*([\s\S]*?)<br/i;
const CONTRACT_LINE = /Type de contrat\s*:\s*<\/strong>\s*([\s\S]*?)<\//i;
const POSTED_TIME = /property="dc:date"[^>]*content="([^"]+)"/;

export async function fetchJobNc(companyId: number): Promise<NormalizedJob[]> {
  const resp = await fetchWithRetry(LISTING_URL, {
    timeoutMs: TIMEOUT_MS,
    init: { headers: conditionalHeaders(companyId, LISTING_URL) },
  });
  const jobs = parseJobNcListing(await resp.text()).map((row) => mapJobNcRow(row, companyId));
  rememberResponse(companyId, LISTING_URL, resp, jobs.length);
  return jobs;
}

/** Pure. Every offer row of a listing page; a row without a title link is no offer. */
export function parseJobNcListing(html: string): JobNcRow[] {
  const rows: JobNcRow[] = [];
  for (const match of html.matchAll(ROW)) {
    const row = parseRow(match[1] ?? '');
    if (row) rows.push(row);
  }
  return rows;
}

/** Pure. A row as a NormalizedJob. A row with no stated time is dated by the read, and marked so. */
export function mapJobNcRow(row: JobNcRow, companyId: number): NormalizedJob {
  const posted = row.postedIso ? new Date(row.postedIso) : null;
  const dated = posted !== null && !Number.isNaN(posted.getTime());
  const header = [
    row.company ? `Hiring company: ${row.company}.` : '',
    row.contract ? `Contract type: ${row.contract}.` : '',
  ]
    .filter((s) => s.length > 0)
    .join(' ');
  return {
    companyId,
    employer: cleanEmployer(row.company),
    externalId: row.slug,
    title: row.title,
    url: `${SITE_ORIGIN}/offres/${row.slug}`,
    location: row.place ?? '',
    description: header && row.teaser ? `${header}\n\n${row.teaser}` : header || row.teaser,
    postedAt: dated ? posted : new Date(),
    ...(dated ? {} : { undated: true }),
  };
}

function parseRow(inner: string): JobNcRow | null {
  const titleCell = cellOf(inner, 'title');
  const link = titleCell === null ? null : TITLE_LINK.exec(titleCell);
  if (titleCell === null || link === null) return null;
  const title = text(link[2] ?? '');
  if (title.length === 0) return null;
  const details = cellOf(inner, 'field-nom-entreprise') ?? '';
  return {
    slug: link[1] ?? '',
    title,
    teaser: text(titleCell.replace(TITLE_STRONG, '')).replace(/^•\s*/, ''),
    company: fieldOf(details, COMPANY_LINE),
    place: fieldOf(details, PLACE_LINE),
    contract: fieldOf(details, CONTRACT_LINE),
    postedIso: POSTED_TIME.exec(details)?.[1] ?? null,
  };
}

function cellOf(row: string, field: string): string | null {
  const match = new RegExp(`<td[^>]*views-field-${field}[^>]*>([\\s\\S]*?)<\\/td>`).exec(row);
  return match?.[1] ?? null;
}

function fieldOf(source: string, pattern: RegExp): string | null {
  const value = pattern.exec(source)?.[1];
  if (value === undefined) return null;
  const clean = text(value);
  return clean.length > 0 ? clean : null;
}

/** Markup to the words a reader sees: tags out, entities decoded, runs of white space made one. */
function text(html: string): string {
  return decodeHtmlEntities(stripHtml(html)).replace(/\s+/g, ' ').trim();
}
