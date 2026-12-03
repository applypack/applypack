import { z } from 'zod';
import { findCountry } from '../countries';
import { cleanEmployer } from '../employer';
import { fetchWithRetry } from '../http';
import type { NormalizedJob } from '../types';
import { safeDate } from './dates';
import type { FetchContext } from './fetch-context';

const ENDPOINT = 'https://ceruleanjobs.com/api/search';
const LISTING = 'https://ceruleanjobs.com/jobs/';
/** What is kept of a description should the API ever send a long one (datasets/map.ts keeps as much). */
const MAX_DESCRIPTION_CHARS = 60_000;
const PAGE_SIZE = 48; // The public API's maximum.
const MAX_PAGES = 3;
/** The Search API cuts `description` at this many characters (its developer page, read 2026-12-02). */
const EXCERPT_CHARS = 300;
const EXCERPT_NOTE = 'Excerpt only (Cerulean) — the full posting is behind the link.';
const pageSchema = z.object({ results: z.array(z.unknown()), hasMore: z.boolean() });
const jobSchema = z.object({
  slug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  url: z.string(),
  title: z.string().trim().min(1),
  brand: z.object({ name: z.string().optional() }).nullish(),
  city: z.string().nullish(),
  region: z.string().nullish(),
  country: z.string().nullish(),
  description: z.string().nullish(),
  summary: z.string().nullish(),
  datePosted: z.string().nullish(),
});

export function mapCeruleanJob(raw: unknown, companyId: number): NormalizedJob | null {
  const parsed = jobSchema.safeParse(raw);
  if (!parsed.success) return null;
  const j = parsed.data;
  // The link is built here, from the slug: whatever rides on the API's own (a query, a fragment) is not kept.
  const url = `${LISTING}${j.slug}/`;
  if (j.url.split(/[?#]/, 1)[0] !== url) return null;
  const text = (j.description?.trim() || j.summary?.trim() || '').slice(0, MAX_DESCRIPTION_CHARS);
  const country = j.country ? findCountry(j.country) : null;
  return {
    companyId,
    externalId: j.slug,
    employer: cleanEmployer(j.brand?.name),
    title: j.title,
    url,
    location: [...new Set([j.city, j.region, j.country].filter(Boolean))].join(', '),
    ...(country && { locationHints: { countries: [country.code] } }),
    // The model scores what it is given: a cut-off text says it is one, as Adzuna's does.
    description: text.length <= EXCERPT_CHARS ? [text, EXCERPT_NOTE].filter(Boolean).join('\n\n') : text,
    postedAt: safeDate(j.datePosted),
  };
}

// The default feed is newest first. Read a bounded window on each read; no
// credentials or profile text leave ApplyPack, and the listing's link is the
// vendor's own, untagged. The API accepts one country. A redirect is refused,
// so the read never leaves the vendor's host.
export async function fetchCerulean(companyId: number, context: FetchContext): Promise<NormalizedJob[]> {
  const url = new URL(ENDPOINT);
  url.searchParams.set('limit', String(PAGE_SIZE));
  const [country] = context.countries;
  if (country && context.countries.length === 1 && context.regions.length === 0) {
    url.searchParams.set('country', country);
  }
  const jobs = new Map<string, NormalizedJob>();
  for (let page = 0; page < MAX_PAGES; page++) {
    url.searchParams.set('offset', String(page * PAGE_SIZE));
    const response = await fetchWithRetry(url.toString(), { init: { redirect: 'error' } });
    const { results, hasMore } = pageSchema.parse(await response.json());
    let read = 0;
    for (const row of results) {
      const job = mapCeruleanJob(row, companyId);
      if (!job) continue;
      read++;
      if (!jobs.has(job.externalId)) jobs.set(job.externalId, job);
    }
    // A page of rows none of which reads is the API changing shape, not an empty board (gotcha 13).
    if (results.length > 0 && read === 0) throw new Error('Cerulean: schema invalid — no row of the page could be read');
    if (!hasMore || results.length === 0) break;
  }
  return [...jobs.values()];
}
