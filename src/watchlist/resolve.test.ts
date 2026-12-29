import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { AtsType } from '@prisma/client';
import { MAX_HOST_REQUESTS, redirectedHome, resolveCompanyUrl, type PageAnswer, type ResolveIo } from './resolve';
import { aiCrawlerTokens } from '../ai-engine';

/** An install running Claude — the .env default (ADR 0036). */
const CLAUDE = { aiTokens: aiCrawlerTokens(['claude_code']) };

/*
 * Every page below reproduces something measured on 2026-09-04 against the
 * twenty-company fixture (docs/company-watchlist.md). The I/O is injected, so
 * these tests are the ladder's logic, not the network's mood.
 */

const RSS = (items: number) =>
  `<?xml version="1.0"?><rss version="2.0"><channel>${'<item><title>Role</title></item>'.repeat(items)}</channel></rss>`;

interface Stub {
  pages?: Record<string, Partial<PageAnswer>>;
  boards?: Record<string, number>;
}

function io(stub: Stub): ResolveIo & { asked: string[]; probed: string[] } {
  const asked: string[] = [];
  const probed: string[] = [];
  return {
    asked,
    probed,
    async get(url) {
      asked.push(url);
      const hit = stub.pages?.[url];
      return { status: hit?.status ?? 404, url: hit?.url ?? url, body: hit?.body ?? '', guarded: hit?.guarded };
    },
    async probe(atsType, atsToken) {
      probed.push(`${atsType}:${atsToken}`);
      const jobs = stub.boards?.[`${atsType}:${atsToken}`];
      return jobs === undefined
        ? { ok: false, error: `HTTP 404 from ${atsType}` }
        : { ok: true, jobsCount: jobs };
    },
  };
}

const paste = (url: string) => ({ name: null, url });

describe('rung 1 — the pasted URL is already a board', () => {
  it('resolves without touching the site', async () => {
    const stub = io({ boards: { 'GREENHOUSE:netlify': 1 } });
    const r = await resolveCompanyUrl(paste('https://job-boards.greenhouse.io/netlify'), stub);
    assert.deepEqual(r.resolution, {
      kind: 'ats',
      atsType: AtsType.GREENHOUSE,
      atsToken: 'netlify',
      jobs: 1,
      via: 'https://job-boards.greenhouse.io/netlify',
    });
    assert.deepEqual(stub.asked, []);
    assert.equal(r.requests, 0);
  });

  // Measured: jobs.ashbyhq.com/Deno answers 200 while the posting API 404s.
  it('does not trust a board URL the vendor will not serve', async () => {
    const r = await resolveCompanyUrl(paste('https://jobs.ashbyhq.com/Deno'), io({}));
    assert.equal(r.resolution.kind, 'watchOnly');
    assert.match((r.resolution as { reason: string }).reason, /public posting API does not serve "deno"/i);
  });
});

describe('rung 2 — the URL redirects onto a board', () => {
  it('says an embed-only board is embed-only, rather than "nothing found"', async () => {
    const stub = io({
      pages: {
        'https://deno.com/robots.txt': { status: 404 },
        'https://deno.com/jobs': { status: 200, url: 'https://jobs.ashbyhq.com/Deno', body: '<html>SPA</html>' },
      },
    });
    const r = await resolveCompanyUrl(paste('https://deno.com/jobs'), stub);
    assert.equal(r.resolution.kind, 'watchOnly');
    assert.match((r.resolution as { reason: string }).reason, /embed-only/);
    // #544: the row is the company's, not its board vendor's "Ashbyhq".
    assert.equal(r.name, 'Deno');
  });

  it('reads the landed URL (deno.com/jobs → jobs.ashbyhq.com/Deno)', async () => {
    const stub = io({
      pages: {
        'https://deno.com/robots.txt': { status: 404 },
        'https://deno.com/jobs': { status: 200, url: 'https://jobs.ashbyhq.com/Deno', body: '<html>SPA</html>' },
      },
      boards: { 'ASHBY:deno': 4 },
    });
    const r = await resolveCompanyUrl(paste('https://deno.com/jobs'), stub);
    assert.equal(r.resolution.kind, 'ats');
    assert.equal(r.careerUrl, 'https://jobs.ashbyhq.com/Deno');
  });
});

describe('rung 3 — the page links to a board', () => {
  const page = (body: string) => ({
    'https://www.netlify.com/robots.txt': { status: 200, body: 'User-agent: *\nAllow: /' },
    'https://www.netlify.com/careers/': { status: 200, body },
  });

  it('confirms the board with the vendor before accepting it', async () => {
    const stub = io({
      pages: page('<a href="https://job-boards.greenhouse.io/netlify/jobs/4224129002">Role</a>'),
      boards: { 'GREENHOUSE:netlify': 1 },
    });
    const r = await resolveCompanyUrl(paste('https://www.netlify.com/careers/'), stub);
    assert.equal(r.resolution.kind, 'ats');
    assert.deepEqual(stub.probed, ['GREENHOUSE:netlify']);
    assert.equal(r.requests, 2);
  });

  it('falls through when the linked board does not resolve', async () => {
    const stub = io({ pages: page('<a href="https://job-boards.greenhouse.io/ghost">Role</a>') });
    const r = await resolveCompanyUrl(paste('https://www.netlify.com/careers/'), stub);
    assert.equal(r.resolution.kind, 'needsBrowser');
  });

  it('names the row from the host when the user gave no name', async () => {
    const stub = io({
      pages: page('<a href="https://job-boards.greenhouse.io/netlify">Role</a>'),
      boards: { 'GREENHOUSE:netlify': 1 },
    });
    assert.equal((await resolveCompanyUrl(paste('https://www.netlify.com/careers/'), stub)).name, 'Netlify');
  });

  it('keeps the name the user typed', async () => {
    const stub = io({
      pages: page('<a href="https://job-boards.greenhouse.io/netlify">Role</a>'),
      boards: { 'GREENHOUSE:netlify': 1 },
    });
    const r = await resolveCompanyUrl({ name: 'Netlify (EU)', url: 'https://www.netlify.com/careers/' }, stub);
    assert.equal(r.name, 'Netlify (EU)');
  });
});

describe('rung 4 — a feed', () => {
  const robots = { 'https://acme.com/robots.txt': { status: 404 } };

  it('takes a declared feed whose own path names jobs', async () => {
    const stub = io({
      pages: {
        ...robots,
        'https://acme.com/careers': {
          status: 200,
          body: '<link rel="alternate" type="application/rss+xml" href="/jobs.rss">',
        },
        'https://acme.com/jobs.rss': { status: 200, body: RSS(12) },
      },
    });
    const r = await resolveCompanyUrl(paste('https://acme.com/careers'), stub);
    assert.deepEqual(r.resolution, { kind: 'feed', url: 'https://acme.com/jobs.rss', items: 12, via: 'https://acme.com/jobs.rss', crawlDelayMs: null });
  });

  it('never fetches a declared blog feed (posthog.com declares /rss.xml)', async () => {
    const stub = io({
      pages: {
        ...robots,
        'https://acme.com/careers': {
          status: 200,
          body: '<link rel="alternate" type="application/rss+xml" href="/rss.xml">',
        },
        'https://acme.com/rss.xml': { status: 200, body: RSS(253) },
      },
    });
    const r = await resolveCompanyUrl(paste('https://acme.com/careers'), stub);
    assert.equal(r.resolution.kind, 'needsBrowser');
    assert.equal(stub.asked.includes('https://acme.com/rss.xml'), false);
  });

  // Measured on automattic.com: WordPress answers a well-formed, item-less
  // feed at any /<x>/feed, so "200 and parses" is not evidence of a source.
  it('rejects a valid feed that carries no entries', async () => {
    const stub = io({
      pages: {
        ...robots,
        'https://acme.com/careers': { status: 200, body: '<h1>Work with us</h1>' },
        'https://acme.com/jobs.rss': { status: 200, body: RSS(0) },
        'https://acme.com/jobs/feed': { status: 200, body: RSS(0) },
        'https://acme.com/careers/feed': { status: 200, body: RSS(0) },
      },
    });
    assert.equal((await resolveCompanyUrl(paste('https://acme.com/careers'), stub)).resolution.kind, 'needsBrowser');
  });

  it('tries the well-known job paths when nothing was declared', async () => {
    const stub = io({
      pages: {
        ...robots,
        'https://acme.com/careers': { status: 200, body: '<h1>Work with us</h1>' },
        'https://acme.com/jobs/feed': { status: 200, body: RSS(3) },
      },
    });
    const r = await resolveCompanyUrl(paste('https://acme.com/careers'), stub);
    assert.equal(r.resolution.kind, 'feed');
    assert.equal((r.resolution as { url: string }).url, 'https://acme.com/jobs/feed');
  });

  // #541: python.org/jobs declares no alternate and links its feed in a plain anchor.
  it('reads a job feed the page links before it guesses a path', async () => {
    const stub = io({
      pages: {
        ...robots,
        'https://acme.com/jobs/': { status: 200, body: '<h1>Jobs</h1><a href="/jobs/feed/rss/">RSS</a>' },
        'https://acme.com/jobs/feed/rss/': { status: 200, body: RSS(40) },
      },
    });
    const r = await resolveCompanyUrl(paste('https://acme.com/jobs/'), stub);
    assert.equal(r.resolution.kind, 'feed');
    assert.equal((r.resolution as { url: string }).url, 'https://acme.com/jobs/feed/rss/');
    assert.equal(stub.asked.includes('https://acme.com/jobs.rss'), false);
  });

  it('ignores a page that answers HTML at a feed path', async () => {
    const stub = io({
      pages: {
        ...robots,
        'https://acme.com/careers': { status: 200, body: '<h1>Work with us</h1>' },
        'https://acme.com/jobs.rss': { status: 200, body: '<!DOCTYPE html><h1>Not found</h1>' },
      },
    });
    assert.equal((await resolveCompanyUrl(paste('https://acme.com/careers'), stub)).resolution.kind, 'needsBrowser');
  });

  // A declared href is content from a page we just fetched, so it is
  // untrusted: `<link rel="alternate" href="http://169.254.169.254/…">` is a
  // perfectly valid tag.
  it('never fetches a declared feed that points at a private address', async () => {
    const stub = io({
      pages: {
        ...robots,
        'https://acme.com/careers': {
          status: 200,
          body: '<link rel="alternate" type="application/rss+xml" href="http://169.254.169.254/jobs.rss">',
        },
        'http://169.254.169.254/jobs.rss': { status: 200, body: RSS(5) },
      },
    });
    const r = await resolveCompanyUrl(paste('https://acme.com/careers'), stub);
    assert.equal(r.resolution.kind, 'needsBrowser');
    assert.equal(stub.asked.includes('http://169.254.169.254/jobs.rss'), false);
  });

  it('never fetches a declared feed on an ADR 0005 host', async () => {
    const stub = io({
      pages: {
        ...robots,
        'https://acme.com/careers': {
          status: 200,
          body: '<link rel="alternate" type="application/rss+xml" href="https://www.linkedin.com/jobs.rss">',
        },
      },
    });
    await resolveCompanyUrl(paste('https://acme.com/careers'), stub);
    assert.equal(stub.asked.some((u) => u.includes('linkedin')), false);
  });

  it('drops a feed whose answer came from somewhere it may not fetch', async () => {
    const stub = io({
      pages: {
        ...robots,
        'https://acme.com/careers': { status: 200, body: '<h1>Work with us</h1>' },
        // A public feed URL that redirects into the private range.
        'https://acme.com/jobs.rss': { status: 200, url: 'http://10.0.0.5/jobs.rss', body: RSS(9) },
      },
    });
    assert.equal((await resolveCompanyUrl(paste('https://acme.com/careers'), stub)).resolution.kind, 'needsBrowser');
  });

  it('spends at most MAX_HOST_REQUESTS on the site', async () => {
    const stub = io({
      pages: { ...robots, 'https://acme.com/careers': { status: 200, body: '<h1>Work with us</h1>' } },
    });
    const r = await resolveCompanyUrl(paste('https://acme.com/careers'), stub);
    assert.ok(r.requests <= MAX_HOST_REQUESTS, `spent ${r.requests}`);
    assert.equal(stub.asked.length, r.requests);
  });
});

describe('rung 5 — the change watch', () => {
  const robots = { 'https://acme.com/robots.txt': { status: 404 } };
  const prose = `<h1>Work with us</h1><p>${'We are hiring engineers. '.repeat(30)}</p>`;

  it('offers a change watch when the page has prose but no board and no feed', async () => {
    const stub = io({ pages: { ...robots, 'https://acme.com/careers': { status: 200, body: prose } } });
    const r = await resolveCompanyUrl(paste('https://acme.com/careers'), stub, CLAUDE);
    assert.equal(r.resolution.kind, 'changeWatch');
    assert.equal((r.resolution as { url: string }).url, 'https://acme.com/careers');
  });

  // ADR 0035's trigger: a host any user can add may ask for its own pacing.
  it("keeps the site's Crawl-delay for our client on the row it offers", async () => {
    const stub = io({
      pages: {
        'https://acme.com/robots.txt': { status: 200, body: 'User-agent: *\nCrawl-delay: 3\nDisallow: /admin' },
        'https://acme.com/careers': { status: 200, body: prose },
      },
    });
    const r = await resolveCompanyUrl(paste('https://acme.com/careers'), stub, CLAUDE);
    assert.deepEqual(r.resolution, { kind: 'changeWatch', url: 'https://acme.com/careers', chars: r.resolution.kind === 'changeWatch' ? r.resolution.chars : 0, crawlDelayMs: 3_000 });
  });

  // TASKS N8: a loading shell is a page drawn in the browser. Hashing it would
  // report the shell, so it is offered for the paste box instead.
  it('offers a page with almost no text for pasting, not for a change watch', async () => {
    const stub = io({
      pages: { ...robots, 'https://acme.com/careers': { status: 200, body: '<div id="root"></div>' } },
    });
    const r = await resolveCompanyUrl(paste('https://acme.com/careers'), stub, CLAUDE);
    assert.deepEqual(r.resolution, { kind: 'needsBrowser', url: 'https://acme.com/careers' });
  });

  // An embed-only board is a different problem, and saying "we will watch the
  // page" would bury the one thing the user could act on.
  it('keeps saying "embed-only" rather than offering a change watch', async () => {
    const stub = io({
      pages: {
        'https://deno.com/robots.txt': { status: 404 },
        'https://deno.com/jobs': { status: 200, url: 'https://jobs.ashbyhq.com/Deno', body: prose },
      },
    });
    const r = await resolveCompanyUrl(paste('https://deno.com/jobs'), stub, CLAUDE);
    assert.equal(r.resolution.kind, 'watchOnly');
    assert.match((r.resolution as { reason: string }).reason, /embed-only/);
  });

  it('still prefers a board over a change watch', async () => {
    const stub = io({
      pages: {
        ...robots,
        'https://acme.com/careers': { status: 200, body: `${prose}<a href="https://job-boards.greenhouse.io/acme">Roles</a>` },
      },
      boards: { 'GREENHOUSE:acme': 7 },
    });
    assert.equal((await resolveCompanyUrl(paste('https://acme.com/careers'), stub, CLAUDE)).resolution.kind, 'ats');
  });

  // #639, measured 2026-10-29: www.monobank.ua/vacancies → 301 monobank.ua:443/vacancies
  // → 301 / → 200, the bank's home page, whose banners would read as "this page changed".
  it('refuses a careers URL that now lands on the home page, and says where it went', async () => {
    const stub = io({
      pages: {
        'https://www.monobank.ua/robots.txt': { status: 404 },
        'https://www.monobank.ua/vacancies': { status: 200, url: 'https://monobank.ua/', body: prose },
      },
    });
    const r = await resolveCompanyUrl(paste('https://www.monobank.ua/vacancies'), stub, CLAUDE);
    assert.equal(r.resolution.kind, 'refused');
    assert.match((r.resolution as { reason: string }).reason, /home page \(https:\/\/monobank\.ua\/\)/);
  });

  it('refuses a home page that draws itself in the browser too: there is nothing to paste either', async () => {
    const stub = io({
      pages: { ...robots, 'https://acme.com/en/careers': { status: 200, url: 'https://acme.com/en/', body: '<div id="root"></div>' } },
    });
    assert.equal((await resolveCompanyUrl(paste('https://acme.com/en/careers'), stub, CLAUDE)).resolution.kind, 'refused');
  });

  it('still takes a board the home page links to: the vendor confirms it', async () => {
    const stub = io({
      pages: {
        ...robots,
        'https://acme.com/careers': { status: 200, url: 'https://acme.com/', body: `${prose}<a href="https://jobs.lever.co/acme">Jobs</a>` },
      },
      boards: { 'LEVER:acme': 4 },
    });
    assert.equal((await resolveCompanyUrl(paste('https://acme.com/careers'), stub, CLAUDE)).resolution.kind, 'ats');
  });
});

describe('redirectedHome — a careers page that now sends you to the front page', () => {
  const home = (pasted: string, landed: string) => redirectedHome(new URL(pasted), new URL(landed));

  it('reads a root or a language root as the front page', () => {
    assert.equal(home('https://www.monobank.ua/vacancies', 'https://monobank.ua/'), true);
    assert.equal(home('https://acme.com/en/careers', 'https://acme.com/en/'), true);
    assert.equal(home('https://acme.com/careers', 'https://acme.com/pt-BR'), true);
    assert.equal(home('https://careers.acme.com/', 'https://acme.com/'), true, 'the careers host handed over to the main one');
  });

  it('lets a careers page that moved, a pasted front page and a careers host through', () => {
    assert.equal(home('https://acme.com/careers', 'https://acme.com/company/careers'), false);
    assert.equal(home('https://acme.com/careers', 'https://acme.com/careers/'), false);
    assert.equal(home('https://acme.com/', 'https://www.acme.com/'), false, 'the user pasted the front page');
    assert.equal(home('https://acme.com/careers', 'https://jobs.acme.com/'), false, "a careers host's front page is its careers page");
    assert.equal(home('https://acme.com/careers', 'https://acme.com/?page_id=42'), false, 'a query names a page');
  });
});

describe('refusals', () => {
  it('refuses an ADR 0005 host before any request', async () => {
    const stub = io({});
    const r = await resolveCompanyUrl(paste('https://www.linkedin.com/company/acme/jobs/'), stub);
    assert.equal(r.resolution.kind, 'refused');
    // The reason is for the person who pasted it: no decision record by number (#544).
    assert.equal((r.resolution as { reason: string }).reason, 'That site is never fetched here — paste the posting text instead.');
    assert.deepEqual(stub.asked, []);
  });

  it('refuses a private address', async () => {
    for (const url of ['http://127.0.0.1:8080/careers', 'http://10.1.2.3/jobs', 'http://169.254.169.254/']) {
      const r = await resolveCompanyUrl(paste(url), io({}));
      assert.equal(r.resolution.kind, 'refused', url);
    }
  });

  it('refuses a public URL that redirects onto a private one', async () => {
    const stub = io({
      pages: {
        'https://acme.com/robots.txt': { status: 404 },
        'https://acme.com/careers': { status: 200, url: 'http://169.254.169.254/latest/meta-data/', body: 'x' },
      },
    });
    const r = await resolveCompanyUrl(paste('https://acme.com/careers'), stub);
    assert.equal(r.resolution.kind, 'refused');
    assert.match((r.resolution as { reason: string }).reason, /public/i);
  });

  it('refuses a path robots.txt disallows, and does not fetch the page', async () => {
    const stub = io({
      pages: { 'https://acme.com/robots.txt': { status: 200, body: 'User-agent: *\nDisallow: /careers' } },
    });
    const r = await resolveCompanyUrl(paste('https://acme.com/careers'), stub);
    assert.equal(r.resolution.kind, 'refused');
    assert.deepEqual(stub.asked, ['https://acme.com/robots.txt']);
  });

  // The fail-safe: omitting the engine list must ask for LESS, not more.
  it('omitting the engine list still refuses an AI-bot ban', async () => {
    const stub = io({
      pages: {
        'https://acme.com/robots.txt': { status: 200, body: 'User-agent: Google-Extended\nDisallow: /' },
      },
    });
    const r = await resolveCompanyUrl(paste('https://acme.com/careers'), stub);
    assert.equal(r.resolution.kind, 'refused');
  });

  it('refuses a path the engine this install runs is banned from (ADR 0005 rule 2)', async () => {
    const stub = io({
      pages: {
        'https://acme.com/robots.txt': { status: 200, body: 'User-agent: ClaudeBot\nDisallow: /\n\nUser-agent: *\nAllow: /' },
      },
    });
    const r = await resolveCompanyUrl(paste('https://acme.com/careers'), stub, CLAUDE);
    assert.equal(r.resolution.kind, 'refused');
    assert.match((r.resolution as { reason: string }).reason, /AI classifier/);
  });

  // Measured: binding on every AI token refused 3 of 16 EU companies whose
  // robots named only a scraper or a dataset crawler (ADR 0036).
  it('does not refuse a Claude install over a ban aimed at another vendor', async () => {
    const stub = io({
      pages: {
        'https://acme.com/robots.txt': { status: 200, body: 'User-agent: bytespider\nDisallow: /\n\nUser-agent: ccbot\nDisallow: /' },
        'https://acme.com/careers': { status: 200, body: '<a href="https://job-boards.greenhouse.io/acme">Role</a>' },
      },
      boards: { 'GREENHOUSE:acme': 4 },
    });
    const r = await resolveCompanyUrl(paste('https://acme.com/careers'), stub, CLAUDE);
    assert.equal(r.resolution.kind, 'ats');
  });

  it('reports an HTTP error with its status (grafana.com/about/careers/ is a 404)', async () => {
    const stub = io({
      pages: { 'https://grafana.com/robots.txt': { status: 404 }, 'https://grafana.com/about/careers/': { status: 404 } },
    });
    const r = await resolveCompanyUrl(paste('https://grafana.com/about/careers/'), stub);
    assert.equal(r.resolution.kind, 'refused');
    assert.match((r.resolution as { reason: string }).reason, /HTTP 404/);
  });

  it('reports a rate limit as itself, not as "no board here" (contentful answered 429)', async () => {
    const stub = io({
      pages: { 'https://acme.com/robots.txt': { status: 404 }, 'https://acme.com/careers': { status: 429 } },
    });
    const r = await resolveCompanyUrl(paste('https://acme.com/careers'), stub);
    assert.equal(r.resolution.kind, 'refused');
    assert.match((r.resolution as { reason: string }).reason, /HTTP 429/);
  });

  it('reports a bot check separately from "nothing found"', async () => {
    const stub = io({
      pages: {
        'https://acme.com/robots.txt': { status: 404 },
        'https://acme.com/careers': { status: 200, body: '<title>Just a moment...</title>' },
      },
    });
    const r = await resolveCompanyUrl(paste('https://acme.com/careers'), stub);
    assert.equal(r.resolution.kind, 'refused');
    assert.match((r.resolution as { reason: string }).reason, /bot check/);
  });

  it('refuses while robots.txt itself is failing', async () => {
    const stub = io({ pages: { 'https://acme.com/robots.txt': { status: 503 } } });
    const r = await resolveCompanyUrl(paste('https://acme.com/careers'), stub);
    assert.equal(r.resolution.kind, 'refused');
    assert.deepEqual(stub.asked, ['https://acme.com/robots.txt']);
  });

  it('says the site did not answer when the request failed outright', async () => {
    const stub = io({ pages: { 'https://acme.com/robots.txt': { status: 404 }, 'https://acme.com/careers': { status: 0 } } });
    const r = await resolveCompanyUrl(paste('https://acme.com/careers'), stub);
    assert.match((r.resolution as { reason: string }).reason, /did not answer/);
  });

  it('says why a name that resolves to a private address was not asked, and asks nothing more (#798)', async () => {
    const guarded = 'Only public posting URLs can be fetched.';
    const stub = io({ pages: { 'https://intranet.example.com/robots.txt': { status: 0, guarded } } });
    const r = await resolveCompanyUrl(paste('https://intranet.example.com/careers'), stub);
    assert.deepEqual(r.resolution, { kind: 'refused', reason: guarded });
    assert.deepEqual(stub.asked, ['https://intranet.example.com/robots.txt']);
  });
});
