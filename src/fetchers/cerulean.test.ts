import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fetchCerulean, mapCeruleanJob } from './cerulean';
import { EMPTY_CONTEXT } from './fetch-context';

const slug = 'example-house-watchmaker-geneva';
const url = `https://ceruleanjobs.com/jobs/${slug}/`;
const listing = {
  slug, url, title: 'Watchmaker', brand: { name: 'Example House' }, city: 'Geneva', region: 'Geneva',
  country: 'Switzerland', description: 'Maintain mechanical watches.', datePosted: '2026-11-30T11:00:00Z',
  localizedUrl: 'https://ceruleanjobs.ch/fr/jobs/example/',
};

test('maps a Cerulean listing to its employer, referral link and source date', () => {
  assert.deepEqual(mapCeruleanJob(listing, 7), {
    companyId: 7, externalId: slug, url: url + '?utm_source=applypack&utm_medium=feed&utm_campaign=jobs-feed', employer: 'Example House', title: 'Watchmaker',
    location: 'Geneva, Switzerland', locationHints: { countries: ['CH'] },
    description: 'Maintain mechanical watches.', postedAt: new Date(listing.datePosted),
  });
  const sparse = mapCeruleanJob({ slug, url, title: 'Buyer', summary: 'Source materials.' }, 7);
  assert.equal(sparse?.employer, null);
  assert.equal(sparse?.description, 'Source materials.');
  assert.equal(sparse?.location, '');
  assert.equal(mapCeruleanJob({ ...listing, url: listing.localizedUrl }, 7), null);
  assert.equal(mapCeruleanJob({ ...listing, title: ' ' }, 7), null);
});

test('adding referral tags preserves the listing identity, query values and fragment', () => {
  const result = mapCeruleanJob({ ...listing, url: url + '?tag=a&tag=b&locale=fr&utm_source=old&utm_source=older#apply' }, 7);
  assert.equal(result?.externalId, slug);
  const link = new URL(result!.url);
  assert.equal(link.origin + link.pathname, url);
  assert.deepEqual(link.searchParams.getAll('utm_source'), ['applypack']);
  assert.equal(link.searchParams.get('utm_medium'), 'feed');
  assert.equal(link.searchParams.get('utm_campaign'), 'jobs-feed');
  assert.deepEqual(link.searchParams.getAll('tag'), ['a', 'b']);
  assert.equal(link.searchParams.get('locale'), 'fr');
  assert.equal(link.hash, '#apply');
});

test('requests a single search country, deduplicates overlapping pages, and caps the read', async (t) => {
  const offsets: string[] = [];
  t.mock.method(globalThis, 'fetch', async (input: string) => {
    const request = new URL(input);
    assert.equal(request.origin + request.pathname, 'https://ceruleanjobs.com/api/search');
    assert.equal(request.searchParams.get('country'), 'CH');
    assert.equal(request.searchParams.get('limit'), '48');
    offsets.push(request.searchParams.get('offset')!);
    return Response.json({ results: [listing, null], hasMore: true });
  });
  assert.equal((await fetchCerulean(7, { countries: ['CH'], regions: [] })).length, 1);
  assert.deepEqual(offsets, ['0', '48', '96']);
});

test('keeps multiple or regional searches global and stops at the end', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async (input: string) => {
    assert.equal(new URL(input).searchParams.has('country'), false);
    return Response.json({ results: [listing], hasMore: false });
  });
  for (const context of [EMPTY_CONTEXT, { countries: ['CH', 'FR'], regions: [] }, { countries: ['CH'], regions: ['EU'] }]) {
    assert.equal((await fetchCerulean(7, context)).length, 1);
  }
  assert.equal(fetch.mock.callCount(), 3);
});

test('an invalid response fails the source read', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ error: 'unavailable' }));
  await assert.rejects(fetchCerulean(7, EMPTY_CONTEXT));
});
