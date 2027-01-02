/** @jsxImportSource hono/jsx */
import { verdictWord } from '../verify-words';
import { Hono } from 'hono';
import { jobSpend, typicalCost } from '../../ai-ledger';
import { costHintText, jobSpendText } from '../../ai-spend';
import { spendHint } from '../cost-hint';
import { displayZone } from '../display-zone';
import { idParam, intQuery } from '../params';
import { JobStatus, type Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../../db';
import { logger } from '../../logger';
import { hashShortId } from '../../text-utils';
import { appliedResumeColumns, copyAsShown, copyChoiceValue, packAsShown, packChoiceValue, readAppliedResumeChoice } from '../applied-resume';
import {
  jobsHref,
  parsePlaces,
  parsePosted,
  parseWorkplaces,
  pastEndPage,
  placeWhere,
  postedWhere,
  tallyFacets,
  type JobsFilters,
} from '../job-facets';
import { getSettings } from '../../settings';
import { allStages, parseStageConfig } from '../stage-config';
import { classifyExistingJob, type Rescored } from '../../jobs/classify-existing';
import { rescoreFlash } from '../rescore-flash';
import { locationMismatchReason, openThroughLine } from '../../jobs/location-reason';
import { fitWhy } from '../fit-why';
import { getActiveProfile, listActiveProfiles } from '../../profiles';
import { isBlankProfile } from '../../profile-guards';
import { extractPostingFacts, fallbackTitle } from '../../jobs/posting-extract';
import { createManualJob, ManualJobSchema, MAX_FIELD_CHARS, MAX_POSTING_CHARS, MIN_DESCRIPTION_CHARS } from '../../jobs/manual-job';
import { onceGuard } from '../once-guard';
import { fetchPostingText } from '../../jobs/posting-url';
import { describeRefresh, foldOps, normaliseDescription, planRefresh, refreshFlash, restoreFlash } from '../../jobs/description-diff';
import { refreshDescription, restoreDescription } from '../../jobs/description-refresh';
import { loadLineDiff } from '../../resume/line-diff';
import { DescriptionRefreshPage } from '../pages/description-refresh';
import { checkLiveness, listVerificationsForJob, verifyJob } from '../../verification/verify';
import { readEvidence } from '../../verification/prompts';
import { addresseeFromFinding } from '../../resume/addressee';
import { livenessCodeLabel } from '../../verification/liveness';
import { JobsListPage } from '../pages/jobs-list';
import { jobHref, jobTabLabels, resolveJobTab, shownMatch, type JobTab } from '../job-tabs';
import { getPack, markPackSent, type PackRow } from '../../pack/store';
import { packFact, tailorSeed } from '../../pack/view';
import { loadPackView } from './pack';
import { loadInterviewView } from './interview';
import { questionKeyParam } from './practice';
import { JobDetailPage } from '../pages/job-detail';
import { JobNewPage } from '../pages/job-new';
import { TargetPage } from '../pages/target';
import { describeStructure, docxStructure } from '../../resume/docx-structure';
import { contentDisposition } from '../../resume/draft-document';
import { oneOffDraft, previousFor } from '../../resume/match-name';
import { nameFromFilename, readResumeUpload, resumeUploadLimit } from '../upload';
import { clearFlashCookie, flashRedirect, parseFlashCookie, refusedField } from '../flash';
import { launcherRefusal } from '../form-refusal';
import { claimRun, findLiveRun, LETTER_FAILED, startRun, updateRun } from '../target-runs';
import { runFailure } from '../run-failure';
import { startComparison } from '../comparison-run';
import { startSuggestionsRun } from '../suggestions-run';
import {
  getCoverLetter,
  getLatestCompanySnapshot,
  getMatch,
  getResume,
  getTailoredCopy,
  listCoverLettersForJob,
  listFacts,
  listMatchesForJob,
  listResumes,
  updateCoverLetterEdit,
  getResumeOriginal,
} from '../../resume/store';
import { preselectAppliedResume, preselectResume } from '../../resume/pick';
import { preselectNote, resumeOptionLabel } from '../resume-label';
import { storedBriefFor } from '../../resume/brief';
import { postingDepth } from '../../resume/brief-depth';
import { domainMismatch, domainNoticeMessage } from '../../resume/domain';
import { postingOrientation } from '../../resume/posting-orientation';
import { rewriteAction } from '../../resume/rewrite';
import { readMatchEvidence, parseMatchMode, readMatchMode, strengthsReport } from '../../resume/match-mode';
import { generateCoverLetter, letterEvidence } from '../../resume/cover-letter';
import {
  countWords,
  COVER_TONES,
  coverGateSources,
  readCoverAngles,
  readActions,
  readHardRequirements,
  readKeywords,
  type CoverTone,
  type PostingBrief,
} from '../../resume/prompts';
import { summaryGuide, type SummaryGuide } from '../../resume/summary-guide';
import { withTableAliases } from '../../resume/keyword-aliases';
import { loadKeywordMatcher, type CountedKeyword } from '../../resume/keyword-matcher';
import { termUsage, type TermUsage } from '../../resume/usage';
import { shownFlags } from '../../resume/red-flags';
import { absentButWritten } from '../../resume/keyword-anchor';
import { factCheck } from '../../resume/fact-check';
import { buildLetterDocx, DOCX_MIME } from '../../resume/docx-write';
import { buildLetterPdf } from '../../resume/pdf-write';
import { letterHead, letterPaper } from '../../resume/letter-head';
import { setCoverAngles } from '../../settings';
import { stageChangeEvent, type StageEventData } from '../stage-events';
import { findMute, mutedKeys } from '../../jobs/employer-store';
import { beginScoreUnscored, loadUnscored, PAGE_SCORE_BATCH } from '../score-run';
import { companyForPage, companyForPrompt, employerKey, hiringName, postingForPrompt, UNNAMED_COMPANY, withoutMuted } from '../../employer';
import { preferredPlaces } from '../place-line';
import { t } from '../../i18n/t';

const PAGE_SIZE = 50;

/** The hidden `tab` a rail form posts, read through the resolver: only a known tab ever reaches a redirect. */
function formTab(value: unknown): JobTab {
  return resolveJobTab({ tab: typeof value === 'string' ? value : null });
}

const ListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  status: z
    .string()
    .optional()
    .transform((v) => (v === '' ? undefined : v))
    .refine(
      (v) =>
        v === undefined || ['NEW', 'ALERTED', 'APPLIED', 'SAVED', 'DISMISSED'].includes(v),
      { message: 'invalid status' },
    ),
  minFit: z
    .string()
    .optional()
    .transform((v) => (v === '' || v === undefined ? '' : v)),
  q: z.string().optional().default(''),
  sort: z
    .enum(['fetchedAt_desc', 'fitScore_desc', 'postedAt_desc', 'title_asc'])
    .default('fetchedAt_desc'),
  verified: z
    .string()
    .optional()
    .transform((v) => (v === '1' ? '1' : '')),
  // ADR 0033: only rows a search of mine can actually take.
  open: z
    .string()
    .optional()
    .transform((v) => (v === '1' ? '1' : '')),
  // ADR 0036: only postings from companies on the watchlist.
  watched: z
    .string()
    .optional()
    .transform((v) => (v === '1' ? '1' : '')),
  // ADR 0056: show the postings of muted companies too.
  muted: z
    .string()
    .optional()
    .transform((v) => (v === '1' ? '1' : '')),
  // Set by the links inside the filter panel: the page they load keeps it open.
  panel: z
    .string()
    .optional()
    .transform((v) => (v === '1' ? '1' : '')),
  // ADR 0028: narrow the list to one search. Empty = every search.
  profile: z.coerce.number().int().positive().optional().catch(undefined),
  // ADR 0031: the facets. Unknown values are dropped, never rejected.
  country: z.string().optional().transform(parsePlaces),
  workplace: z.string().optional().transform(parseWorkplaces),
  posted: z.string().optional().transform(parsePosted),
});

const StatusBodySchema = z.object({
  status: z.enum(['NEW', 'ALERTED', 'APPLIED', 'SAVED', 'DISMISSED']),
  // Stage C: only read when the status is APPLIED. Empty = "don't record one".
  appliedResumeId: z.coerce.number().int().positive().optional(),
});

export const jobsRoute = new Hono();

jobsRoute.get('/jobs', async (c) => {
  const parsed = ListQuerySchema.safeParse({
    page: c.req.query('page'),
    status: c.req.query('status'),
    minFit: c.req.query('minFit'),
    q: c.req.query('q'),
    sort: c.req.query('sort'),
    verified: c.req.query('verified'),
    profile: c.req.query('profile') || undefined,
    country: c.req.query('country'),
    workplace: c.req.query('workplace'),
    posted: c.req.query('posted'),
    open: c.req.query('open'),
    watched: c.req.query('watched'),
    muted: c.req.query('muted'),
    panel: c.req.query('panel'),
  });
  if (!parsed.success) {
    return c.text(t('http.invalidQuery'), 400);
  }
  const { page, status, minFit, q, sort, verified, profile, country, workplace, posted, open, watched, muted, panel } = parsed.data;
  const now = new Date();

  // A posting pasted for a screening is the employer side's, never the search's (#567).
  const where: Prisma.JobWhereInput = { forScreening: false };
  // The first tab is what is still in play; a dismissed posting waits on its own tab (a fresh install's first
  // look was 461 dismissed rows around 2 matches).
  where.status = status ? (status as JobStatus) : { not: JobStatus.DISMISSED };
  const minFitNum = intQuery(minFit);
  // With a search selected both filters read that search's own score, not the
  // best-of — a chip that showed rows another search scored would be a lie.
  // "Open to me" reads the same per-search verdict (ADR 0033): with a search
  // selected, that search's; without one, any search that said yes.
  const openOnly = open === '1' ? { locationMatch: true } : {};
  if (profile) {
    where.scores = {
      some: {
        profileId: profile,
        ...(minFitNum === null ? {} : { fitScore: { gte: minFitNum } }),
        ...openOnly,
      },
    };
  } else {
    if (minFitNum !== null) where.fitScore = { gte: minFitNum };
    if (open === '1') where.scores = { some: { locationMatch: true } };
  }
  if (q.trim().length > 0) {
    where.OR = [
      { title: { contains: q, mode: 'insensitive' } },
      { description: { contains: q, mode: 'insensitive' } },
      { location: { contains: q, mode: 'insensitive' } },
    ];
  }
  if (verified) {
    where.verifications = { some: {} };
  }
  // ★ Only the companies the user put on the watchlist (ADR 0036).
  if (watched === '1') where.company = { watched: true };
  // ADR 0056: a muted company's postings stay stored and out of sight until
  // "Muted companies" or an unmute. A row that names nobody is never hidden.
  const hiddenKeys = muted === '1' ? [] : await mutedKeys();
  const unmuted = withoutMuted(hiddenKeys);
  const hide: Prisma.JobWhereInput[] = unmuted ? [unmuted] : [];
  if (hide.length > 0) where.AND = hide;
  // The facet counts come from the rows matching everything above; each
  // facet then applies the others' selections in tallyFacets. Five narrow
  // columns per row — ~1k rows today; past ~50k move the tally into SQL.
  const facetWhere: Prisma.JobWhereInput = { ...where };
  const facets: Prisma.JobWhereInput[] = [];
  const postedIn = postedWhere(posted, now);
  if (postedIn) facets.push(postedIn);
  const place = placeWhere(country);
  if (place) facets.push(place);
  if (workplace.length > 0) facets.push({ workplace: { in: workplace } });
  const facetAnd = [...hide, ...facets];
  if (facetAnd.length > 0) where.AND = facetAnd;
  // A status tab's count is what the tab would show: every filter but the status itself.
  const { status: _status, ...anyStatusWhere } = where;

  const orderBy = sortToOrderBy(sort);

  const [jobs, facetRows, statusGroups, activeProfile, activeProfiles, mutedHidden, unscored] = await Promise.all([
    prisma.job.findMany({
      where,
      orderBy,
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      // The columns the row renders and no more: with `include` every page
      // carried fifty descriptions, the originals, the summaries and the
      // applied-resume snapshots — 219 KB of text on the 09-04 data for
      // fifteen scalars (audit 2026-09-10, DATA-1).
      select: {
        id: true,
        title: true,
        url: true,
        location: true,
        countries: true,
        regions: true,
        workplace: true,
        fitScore: true,
        salaryMin: true,
        salaryMax: true,
        salaryCurrency: true,
        salaryPeriod: true,
        sourceUpdatedAt: true,
        status: true,
        fetchedAt: true,
        postedAt: true,
        techMatch: true,
        employer: true,
        liveness: true,
        company: { select: { name: true, atsType: true, atsToken: true, watched: true } },
        verifications: {
          select: { verdict: true },
          orderBy: { createdAt: 'desc' },
          take: 1,
        },
        // Only the selected search's row, so the list renders that search's
        // score in place of the best-of.
        ...(profile && { scores: { where: { profileId: profile }, take: 1, select: { fitScore: true } } }),
      },
    }),
    prisma.job.findMany({
      where: facetWhere,
      select: { countries: true, regions: true, workplace: true, postedAt: true, postedAtKnown: true },
    }),
    prisma.job.groupBy({ by: ['status'], where: anyStatusWhere, _count: { _all: true } }),
    getActiveProfile(),
    listActiveProfiles(),
    // What the same filters would show of the muted companies (#540): a search that matches nothing hides nothing.
    hiddenKeys.length > 0 ? prisma.job.count({ where: { ...where, AND: facets, employerKey: { in: hiddenKeys } } }) : 0,
    loadUnscored(),
  ]);
  // The list's own total is one of those counts (or their sum), so it costs no query of its own.
  const statusCounts: Partial<Record<JobStatus, number>> = Object.fromEntries(statusGroups.map((g) => [g.status, g._count._all]));
  const total = status
    ? (statusCounts[status as JobStatus] ?? 0)
    : statusGroups.reduce((sum, g) => (g.status === JobStatus.DISMISSED ? sum : sum + g._count._all), 0);

  const filters: JobsFilters = {
    status: status ?? '',
    minFit,
    q,
    sort,
    verified,
    open,
    watched,
    muted,
    profile: profile ?? null,
    country,
    workplace: workplace.map((w) => w.toLowerCase()),
    posted,
  };
  // A link to a page the list no longer reaches — the last rows muted, dismissed or deleted — lands on its last page (#540).
  const last = pastEndPage(page, total, PAGE_SIZE);
  if (last !== null) return c.redirect(jobsHref(filters, { page: last, panel: panel === '1' }), 302);

  return c.html(
    <JobsListPage
      jobs={jobs}
      total={total}
      page={page}
      pageSize={PAGE_SIZE}
      filters={filters}
      panelOpen={panel === '1'}
      statusCounts={statusCounts}
      facets={tallyFacets(facetRows, { places: country, workplaces: workplace, posted }, now)}
      profiles={activeProfiles.map((p) => ({ id: p.id, name: p.name }))}
      searchPlaces={preferredPlaces(activeProfiles)}
      blankProfileBanner={activeProfile !== null && isBlankProfile(activeProfile)}
      mutedHidden={mutedHidden}
      unscored={unscored}
      flash={parseFlashCookie(c.req.header('cookie'))}
    />,
    200,
    { 'Set-Cookie': clearFlashCookie() },
  );
});

/** The notice's one press: the best of the unscored jobs, on the shared progress page, back to Jobs. */
jobsRoute.post('/jobs/score-unscored', (c) => {
  const { run } = beginScoreUnscored({
    limit: PAGE_SCORE_BATCH,
    heading: { running: t('welcome.scoreRun.running'), failed: t('welcome.scoreRun.failed') },
    subtitle: t('jobs.scoreRun.subtitle', { n: PAGE_SCORE_BATCH }),
    backUrl: '/jobs',
    backLabel: t('jobs.backToJobs'),
    resultUrl: '/jobs',
  });
  return c.redirect(`/target/runs/${run.id}`, 303);
});

jobsRoute.get('/jobs/new', (c) =>
  c.html(<JobNewPage flash={parseFlashCookie(c.req.header('cookie'))} />, 200, {
    'Set-Cookie': clearFlashCookie(),
  }),
);

/** Paste a job: the posting, and optionally what it is called — anything left empty is read from the text (#545). */
const PastedJobSchema = ManualJobSchema.extend({
  companyName: z.string().trim().max(MAX_FIELD_CHARS).default(''),
  title: z.string().trim().max(MAX_FIELD_CHARS).default(''),
});

jobsRoute.post('/jobs/new', async (c) => {
  const body = await c.req.parseBody();
  const parsed = PastedJobSchema.safeParse(body);
  if (!parsed.success) {
    const { issues } = parsed.error;
    const required = t('jobRoute.new.required', { min: MIN_DESCRIPTION_CHARS });
    // Answered in place, with what was sent: a redirect brought the form back
    // empty, and the posting someone had just pasted was gone (#770).
    const typed = (name: string): string => (typeof body[name] === 'string' ? (body[name] as string) : '');
    const values = { description: typed('description'), url: typed('url'), companyName: typed('companyName'), title: typed('title'), location: typed('location') };
    const flash = { kind: 'err' as const, text: launcherRefusal(issues, required, ['description']), ...refusedField(c.req.path, issues) };
    return c.html(<JobNewPage flash={flash} values={values} />, 422);
  }
  // The posting is the one thing asked for (#545): whatever of the company, the title and the place was left
  // empty is read from it, as Tailor resume reads a pasted posting — one AI call, or the first line with none.
  const typed = parsed.data;
  const facts = typed.companyName && typed.title ? null : await extractPostingFacts(typed.description);
  const result = await createManualJob({
    ...typed,
    companyName: typed.companyName || facts?.company || UNNAMED_COMPANY,
    title: typed.title || facts?.title || fallbackTitle(typed.description),
    location: typed.location || facts?.location || '',
    salaryMin: typed.salaryMin ?? facts?.salaryMin ?? undefined,
    salaryMax: typed.salaryMax ?? facts?.salaryMax ?? undefined,
  });
  if (result.kind === 'existing') {
    return flashRedirect(`/jobs/${result.job.id}`, 'ok', t('jobRoute.new.existing'));
  }
  return flashRedirect(
    `/jobs/${result.job.id}`,
    'ok',
    result.classified ? t('jobRoute.new.scored') : t('jobRoute.new.unscored'),
  );
});

/**
 * One comparison's keywords as both pages want them: alias-table spellings
 * applied on read (so a match stored before an entry highlights the same way)
 * and ordered by the matcher — hardest requirement first, ties broken by how
 * often the posting repeats the term, each row carrying that count (§5).
 */
async function orderedKeywords(
  match: { keywords: unknown; resumeText: string } | null,
  posting: string,
): Promise<(CountedKeyword & { usage?: TermUsage })[]> {
  if (!match) return [];
  const matcher = await loadKeywordMatcher();
  const ordered = matcher.orderKeywords(readKeywords(match.keywords).map(withTableAliases), posting);
  // How long and how lately the judged text shows each term at work (TASKS R8) — read on every view, never stored.
  const usage = termUsage(ordered, match.resumeText, matcher, new Date());
  return ordered.map((k) => (usage.has(k.term) ? { ...k, usage: usage.get(k.term) } : k));
}

/** The resume a job is linked to: the search that scored it best, else the primary's. */
function linkedResumeOf(
  scores: { profile: { resumeId: number | null } }[],
  primary: { resumeId: number | null } | null,
): number | null {
  return scores[0]?.profile.resumeId ?? primary?.resumeId ?? null;
}

/**
 * The comparison as its card shows it: the red flags the score charged for,
 * and the free ones that are true among the cautions (red-flags.ts:shownFlags).
 * Read on every view, so a row stored before the rule shows the same way.
 */
async function withShownFlags<M extends { redFlags: string[]; cautions: string[]; keywords: unknown }>(match: M): Promise<M> {
  const shown = shownFlags(match.redFlags, readKeywords(match.keywords), await loadKeywordMatcher());
  return { ...match, redFlags: shown.redFlags, cautions: [...match.cautions, ...shown.cautions] };
}

/** Per hard requirement, the terms its note calls absent that the judged text spells (keyword-anchor.ts:absentButWritten). */
async function writtenGateTerms(match: { hardRequirements: unknown; keywords: unknown; resumeText: string } | null) {
  if (!match) return [];
  const matcher = await loadKeywordMatcher();
  const keywords = readKeywords(match.keywords);
  return readHardRequirements(match.hardRequirements).map((gate) => absentButWritten(gate, keywords, match.resumeText, matcher));
}

/**
 * What the first reader looks for in a summary, held against the text this
 * comparison read (summary-guide.ts) — stored rows only, no AI. A quick check
 * shows no edit list to put it in.
 */
async function summaryGuideFor(
  match: { actions: unknown; keywords: unknown; resumeText: string; breakdown: unknown } | null,
  brief: PostingBrief | null,
  jobTitle: string,
): Promise<SummaryGuide | null> {
  if (!match || readMatchMode(match.breakdown) === 'fast') return null;
  return summaryGuide({
    resumeText: match.resumeText,
    actions: readActions(match.actions),
    keywords: readKeywords(match.keywords),
    brief,
    jobTitle,
    matcher: await loadKeywordMatcher(),
  });
}

jobsRoute.get('/jobs/:id', async (c) => {
  const id = idParam(c.req.param('id'));
  if (!Number.isFinite(id)) return c.text(t('http.badId'), 400);

  const [job, settings, resumes, matches, verifications, letters, activeProfile, spentHere, matchCost, verifyCost, letterCost] = await Promise.all([
    prisma.job.findUnique({
      where: { id },
      include: {
        company: { select: { id: true, name: true, atsType: true, atsToken: true, watched: true, checkEvery: true, alertPolicy: true } },
        // F3: the posting this one near-duplicates, and any that
        // near-duplicate it — the link is annotation only (ADR 0018).
        crossListedOf: {
          select: { id: true, title: true, employer: true, company: { select: { name: true, atsType: true } } },
        },
        crossListings: {
          select: { id: true, title: true, employer: true, company: { select: { name: true, atsType: true } } },
        },
        // Stage C: the resume this application went out with. Only the name is
        // read — the version and text snapshot live on the job itself.
        appliedResume: { select: { name: true } },
        // Every search's verdict, best first (ADR 0028).
        scores: {
          include: {
            profile: {
              select: {
                id: true,
                name: true,
                resumeId: true,
                active: true,
                countries: true,
                regions: true,
                workplace: true,
                residence: true,
                relocation: true,
                // What the stored facts are read against for "How this fit was worked out" (ADR 0064).
                stackRequired: true,
                stackNiceToHave: true,
                stackExclude: true,
                roleTypes: true,
                seniority: true,
                minSalaryUsd: true,
              },
            },
          },
          orderBy: { fitScore: 'desc' },
        },
      },
    }),
    getSettings(),
    listResumes(),
    listMatchesForJob(id),
    listVerificationsForJob(id),
    listCoverLettersForJob(id),
    getActiveProfile(),
    // What the AI spent here, and what the three expensive buttons usually
    // cost — read off the ledger, no call spent (ADR 0055).
    jobSpend(id),
    typicalCost('resume-match'),
    typicalCost('job-verify'),
    typicalCost('cover-letter'),
  ]);
  if (!job) return c.text(t('http.notFound'), 404);

  // Who this company is to the mute list (ADR 0056): the employer an
  // aggregator named, or the source when it is the employer; nobody else.
  const hiring = hiringName(job.employer, job.company);
  const hiringKey = hiring === null ? null : employerKey(hiring);
  const muted = hiringKey === null ? null : await findMute(hiringKey);

  // The search that speaks for this posting is the one that scored it best,
  // not merely the primary (ADR 0028) — its linked resume wins the preselect.
  // Falls back to the primary for a posting nothing has scored yet.
  const winning = job.scores[0]?.profile ?? null;
  const linkedResumeId = linkedResumeOf(job.scores, activeProfile);
  // ?match=<id> shows another comparison; default is the linked resume's latest (shownMatch). Same for ?letter.
  const requestedMatch = idParam(c.req.query('match'));
  const applicationPack = await loadPackView(id, job.url);
  // The copy Save on the Tailor page kept for this posting (ADR 0066).
  const tailoredCopy = await getTailoredCopy(id);
  const selected = shownMatch(matches, requestedMatch, linkedResumeId);
  const requestedLetter = idParam(c.req.query('letter'));
  const selectedLetter = letters.find((l) => l.id === requestedLetter) ?? letters[0] ?? null;
  const suggested = preselectResume(resumes, `${job.title} ${job.description}`, linkedResumeId);
  const linkedSearch = winning?.resumeId ? winning : activeProfile;
  const suggestedNote = preselectNote(suggested && suggested.id === linkedResumeId ? 'linked' : 'overlap', linkedSearch?.name ?? null);
  const resumeOptions = resumes.map((r) => ({ id: r.id, label: resumeOptionLabel(r, r.id === suggested?.id ? suggestedNote : null) }));
  // "Mark applied" starts on the resume this posting was actually compared
  // with — the comparison on screen — and only falls back to the page's own
  // preselect (Stage C).
  const appliedPick = preselectAppliedResume(resumes, selected?.resumeId ?? null, suggested);

  // The cover card starts where the letter on show was generated (#581), and
  // the letter distils the latest comparison with the resume it preselects; a
  // quick check carries no strengths to distil (#89) unless an earlier full
  // report of the same resume lends them, as after Save as vN (#642).
  const coverResumeId = resumes.find((r) => r.id === selectedLetter?.resumeId)?.id ?? suggested?.id ?? null;
  const coverMatch = matches.find((m) => m.resumeId === (coverResumeId ?? resumes[0]?.id)) ?? null;
  const quickCheck =
    coverMatch && strengthsReport(coverMatch, matches, coverMatch.resume.hidden) === null
      ? { matchId: coverMatch.id, resumeName: coverMatch.resume.name }
      : null;

  const interview = await loadInterviewView(job, resumeOptions, suggested?.id ?? null, questionKeyParam(c.req.query('q')));

  const flashCookie = parseFlashCookie(c.req.header('cookie'));
  const selectedKeywords = await orderedKeywords(selected, job.description);
  const selectedSummaryGuide = selected
    ? await summaryGuideFor(
        selected,
        await storedBriefFor({ id: job.id, title: job.title, companyName: hiringName(job.employer, job.company) ?? '', location: job.location, description: job.description }),
        job.title,
      )
    : null;
  return c.html(
    <JobDetailPage
      tab={resolveJobTab({ tab: c.req.query('tab'), match: c.req.query('match'), letter: c.req.query('letter') })}
      tabs={jobTabLabels({
        matchScore: selected?.matchScore ?? null,
        copyScore: matches.find((m) => m.id === tailoredCopy?.matchId)?.matchScore ?? null,
        letters: letters.length,
        verdict: verifications[0]?.verdict ?? null,
        pack: packFact(applicationPack.pack),
        questions: interview.prep?.questions.length ?? 0,
      })}
      job={job}
      appliedResumePicker={{
        resumes: resumes.map((r) => ({ id: r.id, name: r.name })),
        suggestedId: appliedPick?.id ?? null,
        packValue: packChoiceValue(applicationPack.pack),
        copyValue: copyChoiceValue(tailoredCopy),
        copyName: tailoredCopy?.resumeName ?? null,
      }}
      tailoredCopy={tailoredCopy}
      profileScores={job.scores.map((sc) => ({
        profileId: sc.profileId,
        name: sc.profile.name,
        active: sc.profile.active,
        fitScore: sc.fitScore,
        locationMatch: sc.locationMatch,
        // Built from the columns, no AI call (ADR 0032); null when they cannot say.
        locationReason: sc.locationMatch ? null : locationMismatchReason(job, sc.profile),
        openThrough: sc.locationMatch ? openThroughLine({ ...job, source: job.locationSource }, sc.profile) : null,
        summary: sc.summary,
        why: fitWhy(sc, sc.profile, job),
      }))}
      applicationTrackingEnabled={settings.applicationTrackingEnabled}
      pipelineStages={allStages(parseStageConfig(settings.pipelineStages))}
      verification={verifications[0] ?? null}
      verificationCount={verifications.length}
      verificationRun={verifyRunView(id)}
      verifyCost={verifyCost}
      aiSpent={jobSpendText(spentHere)}
      mute={
        hiring !== null && hiringKey !== null
          ? { name: hiring, key: hiringKey, muted: muted ? { reason: muted.reason, since: muted.createdAt } : null }
          : null
      }
      resumeMatch={{
        jobId: id,
        resumes: resumeOptions,
        // A comparison asked for by its id leaves the select on its resume: the next
        // Compare would otherwise run another resume than the one on screen (#770).
        suggestedResumeId: (requestedMatch !== null ? resumes.find((r) => r.id === selected?.resumeId)?.id : undefined) ?? suggested?.id ?? null,
        matches,
        selected: selected && (await withShownFlags(selected)),
        selectedKeywords,
        selectedWritten: await writtenGateTerms(selected),
        selectedSummaryGuide,
        job: { title: job.title, companyName: companyForPage(job.employer, job.company) },
        verification: verifications[0] ?? null,
        costHint: costHintText(matchCost),
        rebuildCost: await spendHint('resume-match'),
      }}
      applicationPack={applicationPack}
      interview={interview}
      coverLetters={{
        copyResumeId: tailoredCopy?.resumeId ?? null,
        jobId: id,
        resumes: resumeOptions,
        suggestedResumeId: coverResumeId,
        letters,
        selected: selectedLetter,
        hasCompanyFacts: Boolean(verifications[0]?.companySnapshot?.trim()),
        angles: readCoverAngles(settings.coverAngles),
        addressee: addresseeFromVerification(verifications[0]?.evidence, hiring ?? ''),
        quickCheck,
        costHint: costHintText(letterCost),
      }}
      flash={flashCookie}
    />,
    200,
    { 'Set-Cookie': clearFlashCookie() },
  );
});

jobsRoute.post('/jobs/:id/status', async (c) => {
  const id = idParam(c.req.param('id'));
  if (!Number.isFinite(id)) return c.text(t('http.badId'), 400);

  const form = await c.req.parseBody();
  // The picker's answer: a resume, none, or the application pack's file.
  const choice = readAppliedResumeChoice(form.appliedResumeId);
  const parsed = StatusBodySchema.safeParse({
    status: form.status,
    appliedResumeId: choice.kind === 'set' ? choice.id : undefined,
  });
  if (!parsed.success) return c.text(t('http.invalidStatus'), 400);
  // The update below throws on a row that is not there; a missing job is a 404, not a 500.
  if (!(await prisma.job.findUnique({ where: { id }, select: { id: true } }))) return c.text(t('http.notFound'), 404);

  // `alertedAt` is when an alert went out, and only a delivery writes it: a status set by hand stamped it with
  // "now", counted an alert nobody sent and overwrote the time of the real one.
  const data: Prisma.JobUpdateInput = { status: parsed.data.status };
  let sentPack: ReturnType<typeof packAsShown<PackRow>> = null;

  // When the user marks a job APPLIED and tracking is on, seed the funnel
  // so it shows up on /applications immediately. Don't overwrite existing
  // pipelineStage / appliedAt — user may have backdated them.
  let seedEvent: StageEventData | null = null;
  if (parsed.data.status === 'APPLIED') {
    const settings = await getSettings();
    if (settings.applicationTrackingEnabled) {
      const current = await prisma.job.findUnique({
        where: { id },
        select: { pipelineStage: true, appliedAt: true },
      });
      if (current && !current.pipelineStage) {
        data.pipelineStage = 'applied';
        // F5 (ADR 0024): the seeding is a funnel entry — ledger it.
        seedEvent = stageChangeEvent(id, null, 'applied', current.appliedAt, new Date(), displayZone());
      }
      if (!current?.appliedAt) data.appliedAt = new Date();
    }

    // Stage C. The snapshot is what makes this answerable later: the bytes of
    // a resume are replaced in place on "Upload a new version", so the id and
    // the version alone would name v3 and hand back v5's words. The rules for
    // what counts live in applied-resume.ts, shared with the two paths on
    // /applications that used to record nothing at all (#75).
    // "The application pack's file" (ADR 0063), from the pack tab or the
    // picker: what went out is the pack's text, not the resume's as it stands
    // — and the pack is frozen below, once the status is written.
    if (choice.kind === 'pack') {
      sentPack = packAsShown(await getPack(id), choice.at);
      // Prepared again since the page was drawn, or not ready: its file is not the one the person looked at.
      if (!sentPack) return flashRedirect(jobHref(id, 'pack'), 'err', t('pack.flash.changed'));
    }
    // "The copy tailored for this job" (ADR 0066): the same rule — what went out is the copy's text.
    const sentCopy = choice.kind === 'copy' ? copyAsShown(await getTailoredCopy(id), choice.at) : null;
    if (choice.kind === 'copy' && !sentCopy) return flashRedirect(jobHref(id, 'match'), 'err', t('copy.flash.changed'));
    const sent = sentPack ?? sentCopy;
    const requested = sent?.resumeId ?? parsed.data.appliedResumeId;
    const picked = requested ? await getResume(requested) : null;
    const columns = appliedResumeColumns(picked && sent ? { ...picked, text: sent.text } : picked);
    data.appliedResume = columns.appliedResumeId
      ? { connect: { id: columns.appliedResumeId } }
      : { disconnect: true };
    data.appliedResumeVersion = columns.appliedResumeVersion;
    data.appliedResumeText = columns.appliedResumeText;
  }

  const update = prisma.job.update({ where: { id }, data });
  if (seedEvent) {
    await prisma.$transaction([update, prisma.jobStageEvent.create({ data: seedEvent })]);
  } else {
    await update;
  }
  if (sentPack) await markPackSent(id, new Date());
  return c.redirect(jobHref(id, formTab(form.tab)), 303);
});

/** A letter is a page; past this it is something else. */
const MAX_LETTER_CHARS = 20_000;
/** A name, as the card's Addressed to field takes it. */
const MAX_ADDRESSEE_CHARS = 80;

jobsRoute.post('/jobs/:id/reclassify', onceGuard((c) => `reclassify:${c.req.param('id')}`, (c) => `/jobs/${c.req.param('id')}`), async (c) => {
  const id = idParam(c.req.param('id'));
  if (!Number.isFinite(id)) return c.text(t('http.badId'), 400);
  const tab = formTab((await c.req.parseBody()).tab);
  const job = await prisma.job.findUnique({
    where: { id },
    include: { company: { select: { name: true, atsType: true, sourceConfig: true } } },
  });
  if (!job) return c.text(t('http.notFound'), 404);
  let outcome: Rescored;
  try {
    outcome = await classifyExistingJob(job, { keepStatus: false });
  } catch (err) {
    logger.error({ err, jobId: id }, 'web: reclassify failed');
    outcome = { kind: 'failed', reason: '' };
  }
  // Every press says what it came to: a page that comes back looking exactly as it did reads as nothing done.
  const said = rescoreFlash(outcome, job);
  return flashRedirect(jobHref(id, tab), said.kind, said.text);
});

/**
 * #162 stage 3 (ADR 0043): read the company's own listing the verifier
 * found, show the difference, and only on the second POST replace the
 * stored text — keeping it — and re-classify.
 */
jobsRoute.post('/jobs/:id/description/refresh', async (c) => {
  const id = idParam(c.req.param('id'));
  if (!Number.isFinite(id)) return c.text(t('http.badId'), 400);
  const job = await prisma.job.findUnique({ where: { id }, include: { company: { select: { name: true, atsType: true } } } });
  if (!job) return c.text(t('http.notFound'), 404);
  const back = jobHref(id, 'verify', {}, 'verification');
  const [latest] = await listVerificationsForJob(id);
  const url = latest?.postingUrl ?? null;
  if (!url) {
    return flashRedirect(back, 'warn', t('jobRoute.refresh.noListing'));
  }
  const fetched = await fetchPostingText(url, { title: job.title });
  if (!fetched.ok) return flashRedirect(back, 'warn', t('jobRoute.refresh.unreadable', { reason: fetched.error }));
  const text = normaliseDescription(fetched.text);
  const { diffLines } = await loadLineDiff();
  const ops = diffLines(normaliseDescription(job.description), text);
  const plan = planRefresh(job.description, text, ops, job.title);
  if (plan.unchanged) return flashRedirect(back, 'ok', describeRefresh(plan));
  return c.html(
    <DescriptionRefreshPage
      job={{ id, title: job.title, companyName: companyForPage(job.employer, job.company) }}
      url={url}
      plan={plan}
      rows={foldOps(ops)}
      text={text}
    />,
  );
});

jobsRoute.post('/jobs/:id/description', async (c) => {
  const id = idParam(c.req.param('id'));
  if (!Number.isFinite(id)) return c.text(t('http.badId'), 400);
  const job = await prisma.job.findUnique({ where: { id }, include: { company: { select: { name: true, atsType: true, sourceConfig: true } } } });
  if (!job) return c.text(t('http.notFound'), 404);
  const form = await c.req.parseBody();
  const text = typeof form.text === 'string' ? normaliseDescription(form.text) : '';
  if (text.length < MIN_DESCRIPTION_CHARS) {
    return flashRedirect(jobHref(id, 'verify', {}, 'verification'), 'warn', t('jobRoute.refresh.tooShort'));
  }
  if (text.length > MAX_POSTING_CHARS) {
    return flashRedirect(jobHref(id, 'verify', {}, 'verification'), 'warn', t('jobRoute.refresh.tooLong', { max: MAX_POSTING_CHARS }));
  }
  const swap = await refreshDescription(job, text);
  return flashRedirect(`/jobs/${id}`, 'ok', refreshFlash(job.description.length, swap.job.description.length, swap.reclassified));
});

jobsRoute.post('/jobs/:id/description/restore', async (c) => {
  const id = idParam(c.req.param('id'));
  if (!Number.isFinite(id)) return c.text(t('http.badId'), 400);
  const job = await prisma.job.findUnique({ where: { id }, include: { company: { select: { name: true, atsType: true, sourceConfig: true } } } });
  if (!job) return c.text(t('http.notFound'), 404);
  const swap = await restoreDescription(job);
  if (!swap) return flashRedirect(`/jobs/${id}`, 'warn', t('jobRoute.restore.nothing'));
  return flashRedirect(`/jobs/${id}`, 'ok', restoreFlash(swap.job.description.length, swap.reclassified));
});

jobsRoute.post('/jobs/:id/verify', async (c) => {
  const id = idParam(c.req.param('id'));
  if (!Number.isFinite(id)) return c.text(t('http.badId'), 400);
  const job = await prisma.job.findUnique({
    where: { id },
    include: { company: { select: { name: true, atsType: true, atsToken: true } } },
  });
  if (!job) return c.text(t('http.notFound'), 404);

  // Rungs 1-2 (ADR 0016): free ATS-API / page checks. A resolved verdict
  // stops there at $0; `deep=1` (the "Deep check" button) always goes to AI.
  // The whole ladder runs on the progress page (#161): the free rungs' answer
  // lands under their step within seconds, the research step names what it
  // checks, and a closed tab loses nothing. One run per job at a time.
  const form = await c.req.parseBody().catch(() => ({}) as Record<string, unknown>);
  const deep = form['deep'] === '1';
  const back = jobHref(id, 'verify', {}, 'verification');
  const { run, joined } = claimRun(VERIFY_RUN_KEY(id), {
    steps: deep ? ['verify'] : ['liveness', 'verify'],
    jobTitle: job.title,
    resumeName: '',
    jobId: id,
    heading: { running: t('jobRoute.verify.running'), failed: t('jobRoute.verify.failed') },
    subtitle: deep ? t('jobRoute.verify.deep') : job.url ? t('jobRoute.verify.freeFirst') : t('jobRoute.verify.noUrl'),
    backUrl: back,
    backLabel: t('job.backToTheJob'),
  });
  if (joined) return c.redirect(`/target/runs/${run.id}`, 303);
  startRun(run.id, async () => {
    if (!deep) {
      const live = await checkLiveness({
        id: job.id,
        url: job.url,
        externalId: job.externalId,
        atsType: job.company.atsType,
        atsToken: job.company.atsToken,
      });
      // What the free rungs found, in the step's own line and again inside the flash's whole sentence —
      // never the rung's number, which is ours and means nothing to the reader (#655).
      const found = { how: livenessCodeLabel(live.code) ?? live.code };
      updateRun(run.id, { results: { liveness: t('jobRoute.verify.found', found) } });
      if (live.liveness !== 'uncertain') {
        updateRun(run.id, {
          stage: 'done',
          resultUrl: back,
          flashKind: live.liveness === 'expired' ? 'warn' : 'ok',
          flash: live.liveness === 'expired' ? t('jobRoute.verify.closed', found) : t('jobRoute.verify.live', found),
        });
        return;
      }
      updateRun(run.id, { stage: 'verify' });
    }
    let reason: string | null = null;
    const row = await verifyJob(
      {
        id: job.id,
        title: job.title,
        // The web check researches this name: a folder's or a feed's own is not a company to look up (#401).
        companyName: companyForPrompt(job.employer, job.company),
        location: job.location,
        url: job.url,
        description: job.description,
        postedAt: job.postedAt,
      },
      (r) => {
        reason = r;
      },
    );
    updateRun(
      run.id,
      row
        ? {
            stage: 'done',
            resultUrl: back,
            flash: t('jobRoute.verify.done', { verdict: verdictWord(row.verdict) ?? row.verdict, confidence: row.confidence, recommendation: row.recommendation }),
          }
        : { stage: 'error', error: runFailure(t('jobRoute.verify.failedWhat'), reason ?? '', t('jobRoute.verify.failedNext')) },
    );
  });
  return c.redirect(`/target/runs/${run.id}`, 303);
});

/** One verify run per job at a time — a second click joins it, a reload of the job page sees it. */
const VERIFY_RUN_KEY = (jobId: number): string => `verify:${jobId}`;

function verifyRunView(jobId: number): { id: string; startedAt: number } | null {
  const run = findLiveRun(VERIFY_RUN_KEY(jobId));
  return run ? { id: run.id, startedAt: run.startedAt } : null;
}

jobsRoute.post('/jobs/:id/match', async (c) => {
  const id = idParam(c.req.param('id'));
  if (!Number.isFinite(id)) return c.text(t('http.badId'), 400);
  const form = await c.req.parseBody();
  const resumeId = idParam(form.resumeId);
  if (!Number.isFinite(resumeId)) return c.text(t('http.badResumeId'), 400);

  const baseId = idParam(form.matchId);
  const [job, row, base] = await Promise.all([
    prisma.job.findUnique({ where: { id }, include: { company: { select: { name: true, atsType: true } } } }),
    getResume(resumeId),
    Number.isFinite(baseId) ? getMatch(baseId) : null,
  ]);
  if (!job || !row) return c.text(t('http.notFound'), 404);
  // The comparison a re-run starts from (the editor's form and Rebuild keywords
  // send it). On the scratch row it IS the resume: the row may hold another
  // upload by now, so its file name and text are the ones to judge again.
  const oneOff = row.hidden && base && base.jobId === id && base.resumeId === row.id ? base : null;
  const resume = oneOff ? { ...row, name: oneOff.resumeName || row.name, text: oneOff.resumeText } : row;

  // The targeted view posts its edited text; a non-empty draft is judged instead of the stored version.
  const draftText = typeof form.draftText === 'string' ? form.draftText.replace(/\r\n/g, '\n').trim() : '';
  const text = draftText.length > 0 ? draftText : resume.text;
  const draft = oneOff ? oneOffDraft(oneOff, text) : text !== resume.text;
  const toTarget = form.next === 'target' || form.next === 'editor';
  return startComparison(c, {
    jobId: id,
    job: postingForPrompt(job),
    resume,
    text,
    // The quick check unless the form asked for the full report (ADR 0029).
    mode: parseMatchMode(form.mode),
    // A one-off's re-run judges as its first run did; one of the user's own resumes always has their evidence (R1).
    evidence: row.hidden ? (oneOff ? readMatchEvidence(oneOff.breakdown) : 'text') : 'own',
    // "Rebuild keywords": read the terms out of the posting again instead of
    // inheriting the frame this posting has been carrying (issue #79).
    rebuild: form.rebuild === '1',
    force: form.force === '1',
    resultUrl: (matchId) => (toTarget ? `/jobs/${id}/target?match=${matchId}` : `/jobs/${id}?match=${matchId}#resume-match`),
    label: draft ? t('jobRoute.match.draft') : `"${resume.name}"`,
    draft,
  }, toTarget
    ? { url: `/jobs/${id}/target${base ? `?match=${base.id}` : ''}`, label: t('target.run.backToComparison') }
    : { url: jobHref(id, 'match'), label: t('job.backToTheJob') });
});


/** "Get suggestions" on a quick check: the lazy second call, the verdicts and the score untouched (ADR 0029). */
jobsRoute.post('/jobs/:id/matches/:matchId/suggestions', async (c) => {
  const id = idParam(c.req.param('id'));
  const matchId = idParam(c.req.param('matchId'));
  if (!Number.isFinite(id) || !Number.isFinite(matchId)) return c.text(t('http.badId'), 400);
  const form = await c.req.parseBody();
  const [job, match] = await Promise.all([
    prisma.job.findUnique({ where: { id }, include: { company: { select: { name: true, atsType: true } } } }),
    getMatch(matchId),
  ]);
  if (!job || !match || match.jobId !== id) return c.text(t('http.notFound'), 404);
  const resume = await getResume(match.resumeId);
  if (!resume) return c.text(t('http.notFound'), 404);
  const resultUrl =
    form.next === 'target'
      ? `/jobs/${id}/target?match=${matchId}`
      : form.next === 'cover'
        ? `/jobs/${id}?match=${matchId}#cover-letter`
        : `/jobs/${id}?match=${matchId}#resume-match`;
  // "Rewrite them all" asks for the same call over the same verdicts — the
  // score does not move, only the advice — so the already-has-them guard is
  // the default, not the rule.
  if (form.rewrite !== '1' && readMatchMode(match.breakdown) === 'full') {
    return flashRedirect(resultUrl, 'warn', t('jobRoute.suggestions.already'));
  }
  return c.redirect(startSuggestionsRun({ match, job: postingForPrompt(job), resumeName: resume.name, resultUrl }), 303);
});

/**
 * "Rewrite" on one suggestion card. Nothing the comparison decided moves — the
 * keyword verdicts, the score and the edit's target all stay — and the new
 * wording goes through the same gate as the old one, so a rewrite cannot claim
 * what the first wording was refused for.
 */
jobsRoute.post(
  '/jobs/:id/matches/:matchId/actions/:index/rewrite',
  onceGuard((c) => `rewrite:${c.req.param('matchId')}:${c.req.param('index')}`, (c) => `/jobs/${c.req.param('id')}`),
  async (c) => {
  const id = idParam(c.req.param('id'));
  const matchId = idParam(c.req.param('matchId'));
  const index = idParam(c.req.param('index'));
  if (!Number.isFinite(id) || !Number.isFinite(matchId) || !Number.isInteger(index) || index < 0) {
    return c.text(t('http.badId'), 400);
  }
  const [job, match] = await Promise.all([
    prisma.job.findUnique({ where: { id }, include: { company: { select: { name: true, atsType: true } } } }),
    getMatch(matchId),
  ]);
  if (!job || !match || match.jobId !== id) return c.text(t('http.notFound'), 404);
  const form = await c.req.parseBody();
  const back = form.next === 'target' ? `/jobs/${id}/target?match=${matchId}` : `/jobs/${id}?match=${matchId}#resume-match`;

  let reason = '';
  const row = await rewriteAction(
    match,
    postingForPrompt(job),
    index,
    (r) => {
      reason = r;
    },
  );
  if (!row) {
    return flashRedirect(back, 'err', runFailure(t('jobRoute.rewrite.failedWhat'), reason, t('jobRoute.rewrite.failedNext')));
  }
  const written = readActions(row.actions)[index];
  return flashRedirect(
    back,
    written?.replacement ? 'ok' : 'warn',
    written?.replacement
      ? t('jobRoute.rewrite.done')
      : t('jobRoute.rewrite.refused', { why: written?.why ?? t('jobRoute.rewrite.refusedDefault') }),
  );
});

jobsRoute.post('/jobs/:id/cover', async (c) => {
  const id = idParam(c.req.param('id'));
  if (!Number.isFinite(id)) return c.text(t('http.badId'), 400);
  const form = await c.req.parseBody();
  const resumeId = idParam(form.resumeId);
  if (!Number.isFinite(resumeId)) return c.text(t('http.badResumeId'), 400);
  const tone: CoverTone = COVER_TONES.includes(form.tone as CoverTone)
    ? (form.tone as CoverTone)
    : 'warm';
  const angle = (v: unknown, max = 300) =>
    typeof v === 'string' && v.trim().length > 0 ? v.trim().slice(0, max) : undefined;
  // The card form carries saveAngles=1: its values become the saved prefill
  // (clearing a field clears the saved value). The per-letter Regenerate
  // form omits it and REUSES the saved values, so a bare regenerate never
  // wipes them.
  const fromForm = form.saveAngles === '1';
  // Per letter, never saved with the angles: a regenerate carries the name its letter greeted.
  // An emptied field is kept as '' — the team, chosen — so the next Generate starts from it (#581).
  const addressee = typeof form.addressee === 'string' ? form.addressee.trim().slice(0, MAX_ADDRESSEE_CHARS) : undefined;
  const angles = fromForm
    ? {
        whyCompany: angle(form.whyCompany),
        problem: angle(form.problem),
        approach: angle(form.approach),
        notes: angle(form.notes, 500),
      }
    : readCoverAngles((await getSettings()).coverAngles);

  const [job, resume] = await Promise.all([
    prisma.job.findUnique({ where: { id }, include: { company: { select: { name: true, atsType: true } } } }),
    getResume(resumeId),
  ]);
  if (!job || !resume) return c.text(t('http.notFound'), 404);

  if (fromForm) await setCoverAngles(angles);

  // Tone and angles are part of the request: a second Generate with a
  // different tone is different work, not the same work twice.
  const { run, joined } = claimRun(`cover:${id}:${resume.id}:${tone}:${hashShortId(JSON.stringify({ angles, addressee }))}`, {
    steps: ['letter'],
    jobTitle: job.title,
    resumeName: resume.name,
    jobId: id,
    // Started on the job's Cover letter tab, so a failed run leads back there, not to Tailor resume (#673).
    backUrl: jobHref(id, 'letter'),
    backLabel: t('job.backToTheJob'),
  });
  if (joined) return c.redirect(`/target/runs/${run.id}`, 303);
  startRun(run.id, async () => {
    // The copy tailored for this posting is what goes to this employer: its letter is written from that text (ADR 0066).
    const copy = await getTailoredCopy(id);
    const outcome = await generateCoverLetter(
      { id: resume.id, text: copy && copy.resumeId === resume.id ? copy.text : resume.text, version: resume.version, hidden: resume.hidden },
      // The letter goes to an employer: never addressed to a folder's or a feed's own name (#401).
      { id: job.id, title: job.title, companyName: companyForPrompt(job.employer, job.company), location: job.location, description: job.description },
      { tone, angles, addressee },
    );
    if (outcome.kind === 'ok') {
      updateRun(run.id, {
        stage: 'done',
        resultUrl: `/jobs/${id}?letter=${outcome.row.id}#cover-letter`,
        flash: t('letter.drafted', { n: countWords(outcome.row.text), verdict: outcome.row.gateVerdict }),
      });
    } else if (outcome.kind === 'blocked') {
      // ADR 0021: a letter blocked twice is never shown and never saved.
      updateRun(run.id, {
        stage: 'error',
        error: t('letter.run.blocked', { reasons: outcome.reasons.join('; ') }),
      });
    } else {
      updateRun(run.id, { stage: 'error', error: LETTER_FAILED });
    }
  });
  return c.redirect(`/target/runs/${run.id}`, 303);
});

/** Download a letter as a file; the edited text wins when one exists. */
jobsRoute.get('/jobs/:id/cover/:letterId/file/:fmt', async (c) => {
  const id = idParam(c.req.param('id'));
  const letterId = idParam(c.req.param('letterId'));
  const fmt = c.req.param('fmt');
  if (!Number.isFinite(id) || !Number.isFinite(letterId)) return c.text(t('http.badId'), 400);
  if (fmt !== 'pdf' && fmt !== 'docx') return c.text(t('http.badFormat'), 400);
  const letter = await getCoverLetter(letterId);
  if (!letter || letter.jobId !== id) return c.text(t('http.notFound'), 404);
  const [job, resume] = await Promise.all([
    prisma.job.findUnique({
      where: { id },
      include: { company: { select: { name: true, atsType: true } } },
    }),
    getResume(letter.resumeId),
  ]);
  if (!job) return c.text(t('http.notFound'), 404);

  const text = letter.editedText ?? letter.text;
  const slug =
    (hiringName(job.employer, job.company) ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') ||
    'company';
  // The sender and the date on top, on the paper the posting's country prints on (#581).
  const paper = letterPaper(job.countries);
  const file = { paper, head: letterHead(resume?.text ?? '', paper, new Date(), displayZone()) };
  const body = fmt === 'docx' ? buildLetterDocx(text, file) : buildLetterPdf(text, file);
  c.header('Content-Type', fmt === 'docx' ? DOCX_MIME : 'application/pdf');
  c.header('Content-Disposition', contentDisposition(`cover-letter-${slug}.${fmt}`));
  return c.body(new Uint8Array(body));
});

jobsRoute.post('/jobs/:id/cover/:letterId', async (c) => {
  const id = idParam(c.req.param('id'));
  const letterId = idParam(c.req.param('letterId'));
  if (!Number.isFinite(id) || !Number.isFinite(letterId)) return c.text(t('http.badId'), 400);
  const form = await c.req.parseBody();
  const text = typeof form.text === 'string' ? form.text.replace(/\r\n/g, '\n').trim() : '';
  // The card autosaves over fetch and wants JSON back; the no-JS form post
  // wants the usual redirect + flash.
  const wantsJson = (c.req.header('accept') ?? '').includes('application/json');
  if (text.length === 0) {
    return wantsJson
      ? c.json({ error: 'empty' }, 400)
      : flashRedirect(`/jobs/${id}?letter=${letterId}#cover-letter`, 'err', t('jobRoute.cover.empty'));
  }
  if (text.length > MAX_LETTER_CHARS) {
    return wantsJson
      ? c.json({ error: 'too long' }, 400)
      : flashRedirect(`/jobs/${id}?letter=${letterId}#cover-letter`, 'err', t('jobRoute.cover.tooLong', { max: MAX_LETTER_CHARS }));
  }

  const letter = await getCoverLetter(letterId);
  if (!letter || letter.jobId !== id) return c.text(t('http.notFound'), 404);
  const [job, resume, facts, snapshot] = await Promise.all([
    prisma.job.findUnique({ where: { id }, include: { company: { select: { name: true, atsType: true } } } }),
    getResume(letter.resumeId),
    listFacts(),
    getLatestCompanySnapshot(id),
  ]);
  if (!job || !resume) return c.text(t('http.notFound'), 404);

  // Manual edits are re-checked but never blocked — the gate polices the
  // model, not the user (ADR 0021). A `block` verdict is stored and shown.
  // Against the resume's own words, as the generation was (#632).
  const evidence = await letterEvidence(resume);
  const gate = factCheck({
    text,
    sources: coverGateSources(evidence, {
      title: job.title,
      companyName: hiringName(job.employer, job.company) ?? '',
      location: job.location,
      description: job.description,
    }, snapshot),
    facts,
    // The greeting's words are not claims: the person it was generated for, and the company (cover-letter.ts).
    addressee: [letter.addressee, hiringName(job.employer, job.company)].filter(Boolean).join(' '),
    resume: evidence,
  });
  const reverted = text === letter.text;
  await updateCoverLetterEdit(letter.id, {
    editedText: reverted ? null : text,
    gateVerdict: gate.verdict,
    gateNotes: gate.reasons,
  });
  if (wantsJson) {
    return c.json({ gateVerdict: gate.verdict, reasons: gate.reasons, reverted });
  }
  const back = `/jobs/${id}?letter=${letter.id}#cover-letter`;
  if (reverted) return flashRedirect(back, 'ok', t('jobRoute.cover.restored'));
  return gate.verdict === 'block'
    ? flashRedirect(back, 'warn', t('jobRoute.cover.savedFlagged', { reasons: gate.reasons.join('; ') }))
    : flashRedirect(back, 'ok', t('jobRoute.cover.saved', { verdict: gate.verdict }));
});

jobsRoute.get('/jobs/:id/target', async (c) => {
  const id = idParam(c.req.param('id'));
  if (!Number.isFinite(id)) return c.text(t('http.badId'), 400);
  const [job, matches, verifications, primary] = await Promise.all([
    prisma.job.findUnique({
      where: { id },
      include: {
        company: { select: { name: true, atsType: true } },
        scores: { select: { profile: { select: { resumeId: true } } }, orderBy: { fitScore: 'desc' }, take: 1 },
      },
    }),
    listMatchesForJob(id),
    listVerificationsForJob(id),
    getActiveProfile(),
  ]);
  if (!job) return c.text(t('http.notFound'), 404);
  const match = shownMatch(matches, idParam(c.req.query('match')), linkedResumeOf(job.scores, primary));
  if (!match) {
    return flashRedirect(jobHref(id, 'match', {}, 'resume-match'), 'err', t('jobRoute.target.needsComparison'));
  }
  const resume = await getResume(match.resumeId);
  if (!resume) return c.text(t('http.notFound'), 404);
  const jobInput = { id: job.id, title: job.title, companyName: hiringName(job.employer, job.company) ?? '', location: job.location, description: job.description };
  // What the posting itself carried (§17): with little to go on, the page says
  // so rather than letting inferred advice read like the employer's demands —
  // and, from the same stored reading, whether its sector is one this resume
  // shows (ADR 0046).
  const storedBrief = await storedBriefFor(jobInput);
  const depth = postingDepth(storedBrief);
  const domain = domainNoticeMessage(domainMismatch(resume.industries, storedBrief));
  const file = await describeResumeFile(resume);
  // Opened from a pack's tab: its edits come along as applied cards, over the comparison they were made from (#487).
  const pack = c.req.query('from') === 'pack' ? await getPack(id) : null;
  const seed = pack?.matchId === match.id ? tailorSeed(pack) : null;
  return c.html(
    <TargetPage
      job={{ id: job.id, title: job.title, companyName: companyForPage(job.employer, job.company), location: job.location, description: job.description }}
      resume={{ id: resume.id, name: match.resume.name, version: resume.version, ephemeral: resume.hidden }}
      match={await withShownFlags(match)}
      keywords={await orderedKeywords(match, job.description)}
      matches={matches}
      previous={previousFor(match, matches)}
      resumeText={match.resumeText || resume.text}
      postingNotice={depth.notice}
      domainNotice={domain}
      orientation={postingOrientation(storedBrief)}
      summaryGuide={await summaryGuideFor(match, storedBrief, job.title)}
      verification={verifications[0] ?? null}
      fileVerdict={file.verdict}
      cleanHref={file.clean ? `/resumes/${resume.id}/render` : null}
      tailoredCopy={resume.hidden ? null : await getTailoredCopy(id)}
      seed={seed}
      packScore={seed ? (pack?.scoreAfter ?? null) : null}
      rebuildCost={await spendHint('resume-match')}
      flash={parseFlashCookie(c.req.header('cookie'))}
    />,
    200,
    { 'Set-Cookie': clearFlashCookie() },
  );
});

jobsRoute.post('/jobs/:id/target/reupload', async (c, next) => resumeUploadLimit(`/jobs/${c.req.param('id')}/target`)(c, next), async (c) => {
  const id = idParam(c.req.param('id'));
  if (!Number.isFinite(id)) return c.text(t('http.badId'), 400);
  const form = await c.req.parseBody();
  const resumeId = idParam(form.resumeId);
  if (!Number.isFinite(resumeId)) return c.text(t('http.badResumeId'), 400);
  const baseId = idParam(form.matchId);
  const [job, resume, base] = await Promise.all([
    prisma.job.findUnique({ where: { id }, include: { company: { select: { name: true, atsType: true } } } }),
    getResume(resumeId),
    Number.isFinite(baseId) ? getMatch(baseId) : null,
  ]);
  if (!job || !resume) return c.text(t('http.notFound'), 404);
  const upload = await readResumeUpload(form);
  if ('error' in upload) return flashRedirect(`/jobs/${id}/target`, 'err', upload.error);

  // A new file is a new comparison, full stop. It used to open in the editor
  // within a second as a draft over the OLD analysis while a quick check ran
  // behind it — and the result of that check reached the user as a chip they
  // had to notice and click. Nobody did. Now the file goes through the same
  // progress page as any other comparison, the posting's brief is already
  // stored so only the resume is judged, and the page it lands on shows the
  // new score beside the new text. Nothing is saved: the comparison keeps its
  // own snapshot of the text (`draft`), and the resume row is untouched.
  return startComparison(c, {
    jobId: id,
    job: postingForPrompt(job),
    // A one-off comparison is named after its file, and the file as uploaded is not a draft (match-name.ts).
    resume: resume.hidden ? { ...resume, name: nameFromFilename(upload.sourceFilename) } : resume,
    ...(resume.hidden ? { draft: false } : {}),
    text: upload.text,
    // The editor's own action always writes the suggestions: a second button
    // for "the same check without the advice" only ever raised the question of
    // which one to press.
    mode: 'full',
    // Another file in a one-off's place is judged as that one-off was (R1).
    evidence: resume.hidden ? (base ? readMatchEvidence(base.breakdown) : 'text') : 'own',
    rebuild: false,
    force: false,
    resultUrl: (matchId) => `/jobs/${id}/target?match=${matchId}`,
    label: `"${upload.sourceFilename}"`,
  }, { url: `/jobs/${id}/target${base ? `?match=${base.id}` : ''}`, label: t('target.run.backToComparison') });
});

/** The person the verifier found, as the letter's prefilled greeting, with the finding beside it (#162 stage 4). */
function addresseeFromVerification(evidence: unknown, companyName: string): { suggested: string | null; finding: string | null } {
  const finding = readEvidence(evidence).find((e) => e.check === 'named_humans' && e.signal === 'legit')?.finding.trim() ?? null;
  return { suggested: finding ? addresseeFromFinding(finding, companyName) : null, finding };
}

function sortToOrderBy(sort: string): Prisma.JobOrderByWithRelationInput[] {
  switch (sort) {
    case 'fitScore_desc':
      return [{ fitScore: { sort: 'desc', nulls: 'last' } }, { fetchedAt: 'desc' }];
    case 'postedAt_desc':
      // A date nobody gave is when the posting was first seen, not when it went up: those rows follow (#458).
      return [{ postedAtKnown: 'desc' }, { postedAt: 'desc' }];
    case 'title_asc':
      return [{ title: 'asc' }];
    case 'fetchedAt_desc':
    default:
      return [{ fetchedAt: 'desc' }];
  }
}

/**
 * One sentence on what a Save can do with the resume's own file (ADR 0038),
 * and whether the clean re-render is worth offering beside it (ADR 0039).
 * Only a .docx is read from the database. `clean` is true exactly when Save
 * cannot write the whole file — a PDF, plain text, or a layout the patcher
 * only partly reaches; such a save keeps the clean version (ADR 0059).
 */
async function describeResumeFile(resume: { id: number; sourceFilename: string; hidden: boolean }): Promise<{ verdict: string; clean: boolean }> {
  // A one-off check keeps nothing — the comparison holds the text, and Resumes
  // is where a file the user wants to keep is uploaded — and has no Save, so it
  // is not told what one would keep.
  if (resume.hidden) {
    return { verdict: t('jobRoute.file.oneOff'), clean: false };
  }
  if (/\.docx$/i.test(resume.sourceFilename)) {
    const row = await getResumeOriginal(resume.id);
    if (row) {
      const structure = docxStructure(Buffer.from(row.original));
      return { verdict: describeStructure(structure), clean: structure.kind !== 'flow' };
    }
  }
  if (/\.pdf$/i.test(resume.sourceFilename)) {
    return {
      verdict: t('jobRoute.file.pdf'),
      clean: true,
    };
  }
  return { verdict: t('jobRoute.file.text'), clean: true };
}
