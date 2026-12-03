import { z } from 'zod';
import { findCountry } from '../countries';
import { cleanEmployer } from '../employer';
import { fetchWithRetry } from '../http';
import type { NormalizedJob } from '../types';
import { safeDate } from './dates';
import type { FetchContext } from './fetch-context';

const ENDPOINT = 'https://ceruleanjobs.com/api/search';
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
  if (j.url.split(/[?#]/, 1)[0] !== `https://ceruleanjobs.com/jobs/${j.slug}/`) return null;
  const text = j.description?.trim() || j.summary?.trim() || '';
  const country = j.country ? findCountry(j.country) : null;
  return {
    companyId,
    externalId: j.slug,
    employer: cleanEmployer(j.brand?.name),
    title: j.title,
    url: j.url,
    location: [...new Set([j.city, j.region, j.country].filter(Boolean))].join(', '),
    ...(country && { locationHints: { countries: [country.code] } }),
    // The model scores what it is given: a cut-off text says it is one, as Adzuna's does.
    description: text.length <= EXCERPT_CHARS ? [text, EXCERPT_NOTE].filter(Boolean).join('\n\n') : text,
    postedAt: safeDate(j.datePosted),
  };
}

// The default feed is newest first. Read a bounded window on each read; no
// credentials or profile text leave ApplyPack, and the listing's link is the
// vendor's own, untagged. The API accepts one country.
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
    const response = await fetchWithRetry(url.toString());
    const { results, hasMore } = pageSchema.parse(await response.json());
    for (const row of results) {
      const job = mapCeruleanJob(row, companyId);
      if (job && !jobs.has(job.externalId)) jobs.set(job.externalId, job);
    }
    if (!hasMore || results.length === 0) break;
  }
  return [...jobs.values()];
}
