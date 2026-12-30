/** @jsxImportSource hono/jsx */
import { Hono } from 'hono';
import { idParam, switchParam } from '../params';
import { AtsType, JobStatus } from '@prisma/client';
import { z } from 'zod';
import { isUniqueViolation, prisma } from '../../db';
import { logger } from '../../logger';
import { probeAts } from '../../ats-probe';
import { classifyFetchCount, healthUpdate, quietReason, wasSwitchedOff } from '../../fetchers/source-health';
import { getSettings, getSourceKeys, pausedFamilies } from '../../settings';
import { unlockedSources } from '../../source-keys';
import { toStringArray } from '../../text-utils';
import {
  companiesInSegments,
  countsBySegment,
  findCompany,
  segments as packSegments,
} from '../../starter-packs/catalog';
import { resolvePack } from '../../starter-packs/probe';
import { activeWatchlistRun } from '../watchlist-runs';
import { installAiTokens } from '../../watchlist/resolve';
import { currentSuggestions, waitingSuggestions } from '../source-suggestions';
import { clearFlashCookie, firstIssue, flashRedirect, parseFlashCookie, refusedField, safeBack } from '../flash';
import { companyFieldLabel, muteFieldLabel } from '../form-fields';
import {
  boardUrl,
  buildPreview,
  allowedAttempt,
  keyOf,
} from '../../starter-packs/resolve';
import { CompaniesPage, type BlockedLinks } from '../pages/companies';
import { APPLY_URL_DANGEROUS } from '../../apply-link';
import { readBoardInput } from '../add-company';
import { sourceLabel } from '../source-names';
import type { WatchedRow } from '../pages/watchlist';
import {
  StarterPackPreviewPage,
  StarterPackResultPage,
  type PackOrigin,
} from '../pages/starter-pack';
import { findMute, listMutes, muteEmployer, unmuteEmployer } from '../../jobs/employer-store';
import { roleLines, titleWordsOf, type TitleWords } from '../../watchlist/paste';
import { listActiveProfiles } from '../../profiles';
import { packOffers } from '../pack-offers';
import { isBlankProfile } from '../../profile-guards';
import { t } from '../../i18n/t';
import { config } from '../../config';
import { inboxRoots } from '../../datasets/folder-path';
import { readSourceConfig } from '../../datasets/map';
import { folderSummaries } from '../../jobs/source-file-store';
import { foldersReadAgainHint } from '../folder-words-io';
import { localInstall } from '../../local/install';

const NewCompanySchema = z.object({
  name: z.string().min(1).max(100),
  atsType: z.enum([
    AtsType.GREENHOUSE,
    AtsType.LEVER,
    AtsType.ASHBY,
    AtsType.WORKABLE,
    AtsType.SMARTRECRUITERS,
    AtsType.RECRUITEE,
    AtsType.BREEZY,
    AtsType.BAMBOOHR,
    AtsType.PINPOINT,
    AtsType.RIPPLING,
    AtsType.PERSONIO,
    AtsType.TEAMTAILOR,
    AtsType.DOU,
    AtsType.DJINNI,
    AtsType.JOBTECH,
    AtsType.ADZUNA,
    AtsType.FRANCETRAVAIL,
    AtsType.FEED,
    AtsType.CAREER_PAGE,
  ] as const),
  atsToken: z.string().min(1).max(120),
  careerUrl: z.string().url().optional().or(z.literal('')),
});

export const companiesRoute = new Hono();

/** One "how many rows point at this company" row, from a grouped count. */
interface CompanyTally {
  companyId: number;
  n: number;
}
interface ScreeningTally {
  companyId: number;
  screenings: number;
  applicants: number;
}

companiesRoute.get('/companies', async (c) => {
  const companies = await prisma.company.findMany({
    // A pasted job's row and an imported file's (managed on /jobs/import) are not sources the tick reads.
    where: { atsType: { notIn: [AtsType.MANUAL, AtsType.IMPORT] } },
    orderBy: [{ active: 'desc' }, { name: 'asc' }],
    include: { _count: { select: { jobs: true } } },
  });

  const alertedCounts = await prisma.job.groupBy({
    by: ['companyId'],
    // Alerted is a thing that happened, not a status passed through: an Applied job nobody was told about is not one (#770).
    where: { alertedAt: { not: null } },
    _count: { _all: true },
  });
  const alertedMap = new Map<number, number>();
  for (const row of alertedCounts) {
    alertedMap.set(row.companyId, row._count._all);
  }

  // What "Delete" would take beyond the jobs. A job cascades to the
  // application tracked against it, its comparisons, its letters and the
  // screenings that stand on it with their applicants (#833), and the
  // confirm used to count the jobs only — on real data that hid six
  // applications behind "and all its 73 jobs?" (audit, TASKS §14).
  const applicationCounts = await prisma.job.groupBy({
    by: ['companyId'],
    where: { OR: [{ pipelineStage: { not: null } }, { status: JobStatus.APPLIED }] },
    _count: { _all: true },
  });
  const applicationMap = new Map(applicationCounts.map((r) => [r.companyId, r._count._all]));
  // Counted in SQL, one row per company: `groupBy` cannot group across a
  // relation, and loading every match and every letter to tally them in
  // memory would grow with the user's whole history for a confirm string.
  const [matchCounts, letterCounts, screeningCounts] = await Promise.all([
    prisma.$queryRaw<CompanyTally[]>`
      SELECT j."companyId" AS "companyId", count(*)::int AS n
      FROM resume_match m JOIN job j ON j.id = m."jobId" GROUP BY j."companyId"`,
    prisma.$queryRaw<CompanyTally[]>`
      SELECT j."companyId" AS "companyId", count(*)::int AS n
      FROM cover_letter l JOIN job j ON j.id = l."jobId" GROUP BY j."companyId"`,
    prisma.$queryRaw<ScreeningTally[]>`
      SELECT j."companyId" AS "companyId", count(DISTINCT s.id)::int AS screenings, count(a.id)::int AS applicants
      FROM screening s JOIN job j ON j.id = s."jobId" LEFT JOIN applicant a ON a."screeningId" = s.id GROUP BY j."companyId"`,
  ]);
  const matchMap = new Map(matchCounts.map((r) => [r.companyId, r.n]));
  const letterMap = new Map(letterCounts.map((r) => [r.companyId, r.n]));
  const screeningMap = new Map(screeningCounts.map((r) => [r.companyId, r]));

  const settings = await getSettings();
  const paused = pausedFamilies(settings);
  const now = new Date();
  // A page drawn in the browser is a watchlist row only (TASKS N8): it is never
  // fetched, so the source table would list it as a dead source forever.
  const rows = companies.filter((c) => c.atsType !== AtsType.BROWSER_PAGE).map((c) => ({
    id: c.id,
    name: c.name,
    atsType: c.atsType,
    atsToken: c.atsToken,
    active: c.active,
    careerUrl: c.careerUrl,
    jobsTotal: c._count.jobs,
    alertedTotal: alertedMap.get(c.id) ?? 0,
    deleteImpact: {
      jobs: c._count.jobs,
      applications: applicationMap.get(c.id) ?? 0,
      comparisons: matchMap.get(c.id) ?? 0,
      letters: letterMap.get(c.id) ?? 0,
      screenings: screeningMap.get(c.id)?.screenings ?? 0,
      applicants: screeningMap.get(c.id)?.applicants ?? 0,
    },
    lastFetchedAt: c.lastFetchedAt,
    lastFetchStatus: c.lastFetchStatus,
    consecutiveFailures: c.consecutiveFailures,
    lastOkAt: c.lastOkAt,
    // Only sources we actually poll can be judged: a disabled row, or one in
    // a source family the user switched off, is silent by instruction.
    quiet:
      c.active && !paused.includes(c.atsType)
        ? quietReason(c, now)
        : !c.active && wasSwitchedOff(c)
          ? 'off'
          : null,
  }));

  const counts = countsBySegment();
  const packs = packSegments().map((s) => ({
    ...s,
    count: counts.get(s.id) ?? 0,
  }));

  // Postings a watched company put up in the last week — the number the user
  // opens this page for. One grouped count, not one query per row.
  const freshCounts = await prisma.job.groupBy({
    by: ['companyId'],
    where: { companyId: { in: companies.filter((c) => c.watched).map((c) => c.id) }, fetchedAt: { gte: weekAgo(now) } },
    _count: { _all: true },
  });
  const freshMap = new Map(freshCounts.map((r) => [r.companyId, r._count._all]));

  const summaries = companies.some((c) => c.atsType === AtsType.FOLDER) ? await folderSummaries() : new Map();
  const folders = companies
    .filter((c) => c.atsType === AtsType.FOLDER)
    .map((c) => {
      const kept = readSourceConfig(c.sourceConfig);
      return {
        id: c.id,
        name: c.name,
        path: c.atsToken,
        active: c.active,
        include: kept?.include ?? null,
        holds: kept?.holds ?? 'rows',
        summary: summaries.get(c.id),
        lastFetchStatus: c.lastFetchStatus,
        consecutiveFailures: c.consecutiveFailures,
      };
    });

  const flash = parseFlashCookie(c.req.header('cookie'));
  return c.html(
    <CompaniesPage
      companies={rows}
      folders={folders}
      folderHost={{ launcher: localInstall(), roots: inboxRoots(config.APPLYPACK_INBOX_ROOTS) }}
      watchlist={watchedRows(companies, freshMap, titleWordsOf((await listActiveProfiles()).filter((p) => !isBlankProfile(p))))}
      watchlistRun={activeWatchlistRun()}
      packs={packs}
      suggestions={await currentSuggestions()}
      fitPacks={await packOffers()}
      keyedUnlocked={unlockedSources(await getSourceKeys())}
      flash={flash}
      fetchingEnabled={settings.fetchingEnabled}
      muted={await listMutes()}
      blockedLinks={await blockedLinks()}
    />,
    200,
    { 'Set-Cookie': clearFlashCookie() },
  );
});

const MuteFormSchema = z.object({
  name: z.string().trim().min(1).max(120),
  reason: z.string().max(300).optional().default(''),
  back: z.string().optional().default('/companies#muted'),
});

/** ADR 0056: mute a company by name — from its posting, or from the Muted companies card. */
companiesRoute.post('/companies/mutes', async (c) => {
  const body = await c.req.parseBody();
  const back = safeBack(body.back, '/companies#muted');
  const parsed = MuteFormSchema.safeParse(body);
  if (!parsed.success) return flashRedirect(back, 'err', t('mute.flash.invalid', { issue: firstIssue(parsed.error.issues, muteFieldLabel) }), refusedField(c.req.path, parsed.error.issues));
  const mute = await muteEmployer(parsed.data.name, parsed.data.reason);
  if (!mute) return flashRedirect(back, 'err', t('mute.flash.noLetters'));
  const hidden = await prisma.job.count({ where: { employerKey: mute.key } });
  return flashRedirect(back, 'ok', t('mute.flash.muted', { name: mute.name, n: hidden }));
});

companiesRoute.post('/companies/mutes/delete', async (c) => {
  const body = await c.req.parseBody();
  const back = safeBack(body.back, '/companies#muted');
  const mute = typeof body.key === 'string' ? await findMute(body.key) : null;
  if (!mute || !(await unmuteEmployer(mute.key))) return flashRedirect(back, 'err', t('mute.flash.notMuted'));
  // A feed serves the company's postings again on its next tick; a folder's file is read again where the mute turned rows away (#448).
  return flashRedirect(back, 'ok', [t('mute.flash.unmuted', { name: mute.name }), await foldersReadAgainHint()].filter(Boolean).join(' '));
});

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

function weekAgo(now: Date): Date {
  return new Date(now.getTime() - WEEK_MS);
}

/** The watchlist section's rows (TASKS §17), newest interval-first is not a thing — by name. */
function watchedRows(
  companies: readonly {
    id: number;
    name: string;
    atsType: AtsType;
    atsToken: string;
    active: boolean;
    careerUrl: string | null;
    watched: boolean;
    checkEvery: string;
    alertPolicy: string;
    nextCheckAt: Date | null;
    lastContentAlertAt: Date | null;
    pendingContentHash: string | null;
    lastOkAt: Date | null;
    lastFetchStatus: string | null;
    pastedLines: string[];
    pastedNew: string[];
    pastedAt: Date | null;
    _count: { jobs: number };
  }[],
  fresh: Map<number, number>,
  searches: readonly TitleWords[],
): WatchedRow[] {
  return companies
    .filter((c) => c.watched)
    .map((c) => ({
      id: c.id,
      name: c.name,
      atsType: c.atsType,
      atsToken: c.atsToken,
      active: c.active,
      careerUrl: c.careerUrl,
      checkEvery: c.checkEvery,
      alertPolicy: c.alertPolicy,
      nextCheckAt: c.nextCheckAt,
      lastContentAlertAt: c.lastContentAlertAt,
      changePending: c.pendingContentHash !== null,
      lastOkAt: c.lastOkAt,
      lastFetchStatus: c.lastFetchStatus,
      jobsTotal: c._count.jobs,
      newJobs: fresh.get(c.id) ?? 0,
      // The first paste has nothing to be new against, so its role lines are read off the whole page.
      paste:
        c.pastedAt === null
          ? null
          : {
              at: c.pastedAt,
              lines: c.pastedLines.length,
              added: c.pastedNew,
              roles: roleLines(c.pastedNew.length > 0 ? c.pastedNew : c.pastedLines, searches),
            },
    }));
}

// --- sources for the searches' countries (plan §4.3) -----------------------

/** What the running searches' places and stacks call for, against the rows tracked. */
const SuggestedAddSchema = z.object({ atsType: z.string(), atsToken: z.string().min(1).max(120) });

/**
 * Adds one suggested row, inactive like a pack import (ADR 0017). The pair is
 * recomputed here and must be among today's suggestions — the browser
 * round-trips it, so it is not trusted; and the feed is probed first, so a
 * category the board does not know never becomes a silent empty source.
 */
companiesRoute.post('/companies/suggested', async (c) => {
  const form = await c.req.parseBody();
  const parsed = SuggestedAddSchema.safeParse({ atsType: form.atsType, atsToken: form.atsToken });
  if (!parsed.success) {
    return redirectWithFlash('err', t('sources.flash.noSource'));
  }
  const wanted = (await currentSuggestions()).find(
    (s) => s.atsType === parsed.data.atsType && s.atsToken === parsed.data.atsToken && s.state === 'missing',
  );
  if (!wanted) {
    return redirectWithFlash('err', t('sources.flash.notSuggested'));
  }

  const probe = await probeAts(wanted.atsType, wanted.atsToken, { keys: await getSourceKeys() });
  if (!probe.ok) return redirectWithFlash('err', t('companies.flash.probeFailed', { reason: probe.error ?? t('companies.flash.noReason') }));

  try {
    await prisma.company.create({
      data: { name: wanted.name, atsType: wanted.atsType, atsToken: wanted.atsToken, careerUrl: wanted.careerUrl, active: false },
    });
  } catch (err) {
    if (!isUniqueViolation(err)) throw err;
    return redirectWithFlash('err', t('sources.flash.alreadyListed', { name: wanted.name }));
  }
  logger.info({ name: wanted.name, atsToken: wanted.atsToken, jobs: probe.jobsCount }, 'companies: suggested source added');
  return redirectWithFlash('ok', t('sources.flash.added', { name: wanted.name, n: probe.jobsCount ?? 0 }));
});

/**
 * Every fitting source in one press (#148): the missing ones are probed and
 * added ON, the switched-off ones are switched on. A feed that fails its probe
 * is named in the flash and left out — never a silent empty source.
 */
companiesRoute.post('/companies/suggested/all', async (c) => {
  const form = await c.req.parseBody();
  const back = form.next === 'welcome' ? '/welcome?step=sources' : '/companies';
  const keys = await getSourceKeys();
  const enabled: string[] = [];
  const failed: string[] = [];
  for (const s of waitingSuggestions(await currentSuggestions())) {
    if (s.state === 'off' && s.companyId !== null) {
      await prisma.company.update({ where: { id: s.companyId }, data: { active: true } });
      enabled.push(s.name);
      continue;
    }
    const probe = await probeAts(s.atsType, s.atsToken, { keys });
    if (!probe.ok) {
      failed.push(s.name);
      continue;
    }
    try {
      await prisma.company.create({
        data: { name: s.name, atsType: s.atsType, atsToken: s.atsToken, careerUrl: s.careerUrl, active: true },
      });
    } catch (err) {
      // Added from another tab between the listing and now — not a failure.
      if (!isUniqueViolation(err)) throw err;
      continue;
    }
    enabled.push(s.name);
  }
  logger.info({ enabled, failed }, 'companies: suggested sources enabled');
  // Two sentences at most: what was switched on, then what was left out and why.
  const said = [
    enabled.length === 0 ? t('sources.flash.nothingToEnable') : t('sources.flash.enabled', { n: enabled.length, list: enabled.join(', ') }),
    ...(failed.length > 0 ? [t('sources.flash.failed', { n: failed.length, list: failed.join(', ') })] : []),
  ];
  return flashRedirect(back, enabled.length === 0 && failed.length > 0 ? 'err' : 'ok', said.join(' '));
});

// --- starter packs ----------------------------------------------------------

/** Boards already tracked, as the `ATS:token` keys buildPreview dedupes on. */
async function trackedBoardKeys(): Promise<Set<string>> {
  const rows = await prisma.company.findMany({
    select: { atsType: true, atsToken: true },
  });
  return new Set(rows.map((r) => keyOf(r.atsType, r.atsToken)));
}

companiesRoute.post('/companies/starter-pack', async (c) => {
  // Repeated checkboxes collapse to the last value without `all` (gotcha 1).
  const form = await c.req.parseBody({ all: true });
  const chosen = toStringArray(form.segment);
  const next = packOrigin(form.next);
  const targets = companiesInSegments(chosen);
  if (targets.length === 0) {
    return redirectWithFlash('err', t('packs.flash.pickSegment'));
  }

  const preview = buildPreview(await resolvePack(targets), await trackedBoardKeys());
  logger.info(
    {
      segments: chosen,
      toAdd: preview.toAdd.length,
      alreadyAdded: preview.alreadyAdded.length,
      quiet: preview.quiet.map((e) => e.name),
      // The probe's own words ride here; the page says the reason in the reader's language.
      unresolved: preview.unresolved.map((e) => `${e.name}: ${e.reason}${e.detail ? ` (${e.detail})` : ''}`),
    },
    'starter-pack: previewed',
  );

  const labels = packSegments()
    .filter((s) => chosen.includes(s.id))
    .map((s) => s.label);
  return c.html(
    <StarterPackPreviewPage preview={preview} segmentLabels={labels} next={next} />,
  );
});

companiesRoute.post('/companies/starter-pack/import', async (c) => {
  const form = await c.req.parseBody({ all: true });
  const picks = toStringArray(form.pick);
  const next = packOrigin(form.next);
  // "Add and switch on" (#545): the preview has just shown each board answering, so one press may do both.
  const enable = form.enable === '1';
  if (picks.length === 0) {
    return redirectWithFlash('err', t('packs.flash.nonePicked'));
  }

  const added: Array<{
    id: number;
    name: string;
    atsType: string;
    atsToken: string;
  }> = [];
  let skipped = 0;

  for (const pick of picks) {
    const [segment, name, atsType, atsToken] = pick.split('|');
    if (!segment || !name || !atsType || !atsToken) {
      skipped++;
      continue;
    }
    // Only pairs the catalog's own resolve plan allows may be written — the
    // browser round-trips this value, so it is not trusted input. The match
    // also narrows `atsType` from a form string to a vendor we can probe.
    const entry = findCompany(segment, name);
    const attempt = entry && allowedAttempt(entry, atsType, atsToken);
    if (!attempt) {
      logger.warn({ pick }, 'starter-pack: rejected a pick outside the catalog');
      skipped++;
      continue;
    }

    try {
      const created = await prisma.company.create({
        data: {
          name,
          atsType: attempt.atsType,
          atsToken: attempt.atsToken,
          careerUrl: boardUrl(attempt.atsType, attempt.atsToken),
          // Off unless the person pressed "Add and switch on" (ADR 0017 addendum): the base filter
          // turns most of a board away before any AI, and the preview says what switching on costs.
          active: enable,
        },
        select: { id: true, name: true, atsType: true, atsToken: true },
      });
      added.push(created);
    } catch (err) {
      // Unique (atsType, atsToken) — someone added it between preview and now.
      // Anything else is a real failure and must not be counted as "skipped".
      if (!isUniqueViolation(err)) throw err;
      skipped++;
    }
  }

  logger.info({ added: added.length, skipped, enable }, 'starter-pack: imported');
  if (enable && added.length > 0) {
    const text = t('packs.flash.addedOn', { n: added.length });
    return next === 'welcome' ? flashRedirect('/welcome?step=sources', 'ok', text) : redirectWithFlash('ok', text);
  }
  return c.html(<StarterPackResultPage added={added} skipped={skipped} next={next} />);
});

companiesRoute.post('/companies/starter-pack/enable', async (c) => {
  const form = await c.req.parseBody({ all: true });
  const ids = toStringArray(form.id)
    .map(Number)
    .filter((n) => Number.isInteger(n));
  const back = packOrigin(form.next) === 'welcome' ? '/welcome?step=sources' : null;
  if (ids.length === 0) {
    const text = t('packs.flash.noneNamed');
    return back ? flashRedirect(back, 'err', text) : redirectWithFlash('err', text);
  }

  const { count } = await prisma.company.updateMany({
    where: { id: { in: ids }, active: false },
    data: { active: true },
  });
  const text = t('packs.flash.enabled', { n: count });
  return back ? flashRedirect(back, 'ok', text) : redirectWithFlash('ok', text);
});

/** The wizard's boards step threads `next=welcome` through preview → add → enable, so the flow returns to setup. */
function packOrigin(value: unknown): PackOrigin {
  return toStringArray(value).includes('welcome') ? 'welcome' : undefined;
}

/** Sets the posted state (`on=1` / `on=0`), never a flip of the stored one (#635). */
companiesRoute.post('/companies/:id/toggle-active', async (c) => {
  const id = idParam(c.req.param('id'));
  if (!Number.isFinite(id)) return c.text(t('http.badId'), 400);
  const on = switchParam((await c.req.parseBody()).on);
  if (on === null) return redirectWithFlash('err', t('http.noSwitchState'));

  const current = await prisma.company.findUnique({
    where: { id },
    select: { active: true, name: true, atsType: true },
  });
  if (!current) return c.text(t('http.notFound'), 404);
  // TASKS N8: an active row would put a page nothing can read into every tick.
  if (on && !current.active && current.atsType === AtsType.BROWSER_PAGE) {
    return redirectWithFlash('err', t('watchlist.flash.browserOnly', { name: current.name }));
  }
  // The same for a file the user imported: its rows are stored already, and the next ones come from the next file.
  if (on && !current.active && current.atsType === AtsType.IMPORT) {
    return redirectWithFlash('err', t('companies.importedNoFetch', { name: current.name }));
  }
  // And for the row a pasted job is filed under (#683): hidden, never fetched — on, it would be a source that reads nothing.
  if (on && !current.active && current.atsType === AtsType.MANUAL) {
    return redirectWithFlash('err', t('companies.manualNoFetch', { name: current.name }));
  }

  await prisma.company.update({
    where: { id },
    data: { active: on },
  });
  return redirectWithFlash('ok', t(on ? 'companies.flash.enabled' : 'companies.flash.disabled', { name: current.name }));
});

/**
 * Repair path for a quiet source: re-run the same public probe the add form
 * uses. A probe that comes back clean clears the streak, so a source that
 * recovered stops nagging without waiting for the next tick.
 */
companiesRoute.post('/companies/:id/reprobe', async (c) => {
  const id = idParam(c.req.param('id'));
  if (!Number.isFinite(id)) return c.text(t('http.badId'), 400);
  const company = await prisma.company.findUnique({
    where: { id },
    select: { name: true, atsType: true, atsToken: true },
  });
  if (!company) return c.text(t('http.notFound'), 404);

  const probe = await probeAts(company.atsType, company.atsToken, {
    keys: await getSourceKeys(),
    aiTokens: await installAiTokens(),
  });
  if (!probe.ok) {
    return redirectWithFlash(
      'err',
      t('companies.flash.reprobeFailed', { name: company.name, reason: probe.error ?? t('companies.flash.noReason') }),
    );
  }

  const jobsCount = probe.jobsCount ?? 0;
  await prisma.company.update({
    where: { id },
    data: healthUpdate(classifyFetchCount(jobsCount), 0, null, new Date()),
  });
  return redirectWithFlash('ok', t('companies.flash.reprobeOk', { name: company.name, n: jobsCount }));
});

companiesRoute.post('/companies/:id/delete', async (c) => {
  const id = idParam(c.req.param('id'));
  if (!Number.isFinite(id)) return c.text(t('http.badId'), 400);
  const current = await prisma.company.findUnique({
    where: { id },
    select: { name: true, atsType: true },
  });
  if (!current) return c.text(t('http.notFound'), 404);
  await prisma.company.delete({ where: { id } });
  return redirectWithFlash(
    'ok',
    t(current.atsType === AtsType.BROWSER_PAGE ? 'watchlist.flash.removed' : 'companies.flash.deleted', { name: current.name }),
  );
});

/** The fields of "Add one company" a refusal hands back to it (#534). */
const ADD_FIELDS = ['name', 'atsType', 'atsToken', 'careerUrl'] as const;

companiesRoute.post('/companies/new', async (c) => {
  const form = await c.req.parseBody();
  // Every refusal puts the typed values back, so the form is not emptied (#534).
  const draft = { form: c.req.path, values: Object.fromEntries(ADD_FIELDS.map((k) => [k, typeof form[k] === 'string' ? form[k] : ''])) };
  const refuse = (text: string): Response => flashRedirect('/companies', 'err', text, { draft, field: { form: c.req.path, name: 'atsToken' } });
  const parsed = NewCompanySchema.safeParse({
    name: form.name,
    atsType: form.atsType,
    atsToken: form.atsToken,
    careerUrl: form.careerUrl,
  });
  if (!parsed.success) {
    logger.warn(
      { errors: parsed.error.flatten().fieldErrors },
      'companies/new: validation failed',
    );
    return flashRedirect('/companies', 'err', t('companies.flash.invalid', { issue: firstIssue(parsed.error.issues, companyFieldLabel) }), {
      draft,
      ...refusedField(c.req.path, parsed.error.issues),
    });
  }
  const { name, careerUrl } = parsed.data;
  // A board's link names the board, whatever the select said.
  const board = readBoardInput(parsed.data.atsType, parsed.data.atsToken);
  if (!board.ok) return refuse(t('companies.flash.notABoardLink', { ats: sourceLabel(parsed.data.atsType) }));
  const { atsType, atsToken } = board;

  const probe = await probeAts(atsType, atsToken, {
    keys: await getSourceKeys(),
    aiTokens: await installAiTokens(),
  });
  if (!probe.ok) {
    return refuse(t('companies.flash.probeFailed', { reason: probe.error ?? t('companies.flash.noReason') }));
  }

  // Refuse silent overwrites — if the (atsType, atsToken) pair already
  // exists, send the user to the existing row with a hint.
  const existing = await prisma.company.findUnique({
    where: { atsType_atsToken: { atsType, atsToken } },
  });
  if (existing) {
    return refuse(t('companies.flash.exists', { ats: atsType, token: atsToken, name: existing.name }));
  }

  try {
    await prisma.company.create({
      data: {
        name: name.trim(),
        atsType,
        atsToken,
        careerUrl: careerUrl && careerUrl.length > 0 ? careerUrl : null,
        active: true,
      },
    });
  } catch (err) {
    // The findUnique above is a read; two tabs pass it together (ADR 0053).
    if (!isUniqueViolation(err)) throw err;
    return refuse(t('companies.flash.addedElsewhere', { ats: atsType, token: atsToken }));
  }

  const n = probe.jobsCount ?? 0;
  return redirectWithFlash(
    'ok',
    board.picked === null
      ? t('companies.flash.added', { name, n })
      : t('companies.flash.addedFromLink', { name, ats: sourceLabel(atsType), token: atsToken, picked: sourceLabel(board.picked), n }),
  );
});

// --- helpers ----------------------------------------------------------------

/** Back to the list with a flash, in the cookie every page reads (flash.ts) — the watchlist and mute routes land here too. */
function redirectWithFlash(kind: 'ok' | 'err', text: string): Response {
  return flashRedirect('/companies', kind, text);
}

/** How many titles a source's row names; the count beside them is the whole number. */
const BLOCKED_TITLES = 3;

/** The postings whose link was blocked, by the source that brought them (ADR 0068). */
async function blockedLinks(): Promise<BlockedLinks[]> {
  const jobs = await prisma.job.findMany({
    where: { redFlags: { has: APPLY_URL_DANGEROUS } },
    select: { id: true, title: true, company: { select: { name: true, atsType: true } } },
    orderBy: { id: 'desc' },
    take: 500,
  });
  const bySource = new Map<string | null, BlockedLinks>();
  for (const job of jobs) {
    // Pasted postings are one source, the person: the row each stands in is named after its own company (#798).
    const source = job.company.atsType === AtsType.MANUAL ? null : job.company.name;
    const row = bySource.get(source) ?? { source, count: 0, jobs: [] };
    row.count++;
    if (row.jobs.length < BLOCKED_TITLES) row.jobs.push({ id: job.id, title: job.title });
    bySource.set(source, row);
  }
  return [...bySource.values()];
}
