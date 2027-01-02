import { JobStatus } from '@prisma/client';
import { companyForMessage } from '../employer';
import { prisma } from '../db';
import { logger } from '../logger';
import { sendDigest, type QuietSourceAlert } from '../notifier';
import type { InterviewAhead } from '../notify/lines';
import { NO_INTERVIEW_STAGES } from '../web/stage-config';
import { sourceLine } from '../web/pages/attribution';
import { alertsOff } from '../datasets/map';
import { QUIET_STREAK } from '../fetchers/source-health';
import { getSettings, pausedFamilies } from '../settings';
import { lastSuccessfulRunAt } from './cron-run';
import type { AlertJob } from '../types';
import { searchName } from '../search-names';

/** The reach of the very first recap, before there is a previous one to measure from. */
const DIGEST_WINDOW_MS = 24 * 60 * 60 * 1000;

export async function runDigestJob() {
  const started = Date.now();
  // The recap covers what arrived since the last recap, not a fixed day. The
  // digest hours are the user's now (TASKS §16) and there may be several: with
  // 09:00 and 19:00 a fixed 24-hour window would make the evening message
  // repeat the morning's in full. A failed run does not move the mark, so
  // nothing is skipped either; `digest-once.js` does move it, which is right —
  // asking for the recap now means the next one starts from here.
  const previous = await lastSuccessfulRunAt('digest');
  const since = previous ?? new Date(Date.now() - DIGEST_WINDOW_MS);
  logger.info({ since: since.toISOString(), firstEver: previous === null }, 'digest-job: start');

  const found = await prisma.job.findMany({
    where: {
      status: { in: [JobStatus.NEW, JobStatus.ALERTED] },
      fetchedAt: { gte: since },
      // A held match is delivered on its own a few minutes from now (TASKS
      // §16); listing it here too would show the user the same posting twice.
      alertHeldAt: null,
    },
    // The fields the message carries — not the description, the original or
    // the source payload the row also holds (DATA-5).
    select: {
      id: true,
      title: true,
      employer: true,
      location: true,
      countries: true,
      workplace: true,
      url: true,
      fitScore: true,
      salaryMin: true,
      salaryMax: true,
      salaryCurrency: true,
      salaryPeriod: true,
      techMatch: true,
      redFlags: true,
      summary: true,
      fetchedAt: true,
      sourceFile: true,
      company: { select: { name: true, atsType: true, atsToken: true, sourceConfig: true } },
      // The search that scored each posting best, so a reader running several
      // can tell the hunts apart in one list (ADR 0028).
      scores: {
        select: { profile: { select: { name: true } } },
        orderBy: { fitScore: 'desc' },
        take: 2,
      },
    },
    orderBy: [{ fitScore: 'desc' }, { fetchedAt: 'desc' }],
  });
  // A folder set to "No alerts" is left out here as well: its match was never
  // sent and never held, which made it exactly the row this query finds (#391).
  const loud = found.filter((j) => !alertsOff(j.company));
  // A row stored while fetching was paused has no score yet: it is news, in
  // one line, and not a match — the recap used to list each as "fit 0/100" (#392).
  const jobs = loud.filter((j) => j.fitScore !== null);
  const unscored = loud.length - jobs.length;

  const alerts: AlertJob[] = jobs.map((j) => ({
    jobId: j.id,
    title: j.title,
    companyName: companyForMessage(j.employer, j.company),
    location: j.location,
    attribution: sourceLine(j.sourceFile, j.company.name, j.company),
    countries: j.countries,
    workplace: j.workplace,
    url: j.url,
    fitScore: j.fitScore ?? 0,
    salaryMin: j.salaryMin,
    salaryCurrency: j.salaryCurrency,
    salaryPeriod: j.salaryPeriod,
    salaryMax: j.salaryMax,
    techMatch: j.techMatch,
    redFlags: j.redFlags,
    summary: j.summary ?? '',
    // Named only when the posting carries more than one verdict — with a
    // single search the name is noise on every line.
    matchedProfile: j.scores.length > 1 && j.scores[0] ? searchName(j.scores[0].profile.name) : null,
  }));

  // Broadcast, not routed: the digest spans every search, so it goes to every
  // active target rather than to any one search's chat. A send every chat
  // refused throws, and the failed run keeps the mark where it was.
  const unpractised = await interviewsNotPractised();
  const delivery = await sendDigest(alerts, undefined, await quietSources(), undefined, 0, unscored, unpractised);
  const durationMs = Date.now() - started;
  if (delivery.skipped !== null) {
    // Alerts off, or no chat: nothing to recap into. The matches found
    // meanwhile wait as held alerts and arrive on their own when they can.
    logger.info({ reason: delivery.skipped, durationMs }, 'digest-job: nothing sent');
    return { stats: { skipped: 1, reason: delivery.skipped, durationMs } };
  }
  await prisma.job.updateMany({ where: { id: { in: unpractised.map((j) => j.jobId) } }, data: { practiceRemindedAt: new Date() } });
  logger.info({ count: alerts.length, unscored, reminded: unpractised.length, durationMs }, 'digest-job: done');
  return { stats: { count: alerts.length, unscored, durationMs } };
}

/** How many of them one recap names; the rest wait for the next. */
const REMIND_MAX = 3;
/** A card that has not moved for longer than this says nothing about an interview still ahead. */
const STAGE_FRESH_MS = 14 * 24 * 60 * 60 * 1000;

/**
 * Jobs moved to an interview stage lately that nobody has practised for, each
 * named once in its life (ADR 0077). Empty for a person who never practised at all: a
 * reminder is for something they do. Its own query, since the worker imports
 * nothing of src/practice/.
 */
async function interviewsNotPractised(): Promise<InterviewAhead[]> {
  if ((await prisma.practiceAnswer.count()) === 0) return [];
  const rows = await prisma.job.findMany({
    where: {
      pipelineStage: { not: null, notIn: [...NO_INTERVIEW_STAGES] },
      stageEvents: { some: { toStage: { not: null, notIn: [...NO_INTERVIEW_STAGES] }, source: { not: 'backfill' }, recordedAt: { gte: new Date(Date.now() - STAGE_FRESH_MS) } } },
      status: { not: JobStatus.DISMISSED },
      practiceRemindedAt: null,
      practiceAnswers: { none: {} },
    },
    orderBy: { appliedAt: 'desc' },
    take: REMIND_MAX,
    select: { id: true, title: true, employer: true, company: { select: { name: true, atsType: true } } },
  });
  return rows.map((j) => ({ jobId: j.id, title: j.title, companyName: companyForMessage(j.employer, j.company) }));
}

/**
 * Sources that crossed the failure streak (ADR 0019), behind its toggle.
 * Only actively polled rows qualify — a disabled company, or one in a source
 * family the user switched off, is quiet by instruction.
 */
async function quietSources(): Promise<QuietSourceAlert[]> {
  const settings = await getSettings();
  if (!settings.sourceHealthAlerts) return [];
  const disabled = pausedFamilies(settings);
  const rows = await prisma.company.findMany({
    where: {
      active: true,
      consecutiveFailures: { gte: QUIET_STREAK },
      ...(disabled.length > 0 ? { atsType: { notIn: disabled } } : {}),
    },
    select: { name: true, atsType: true, lastFetchStatus: true, consecutiveFailures: true },
    orderBy: [{ consecutiveFailures: 'desc' }, { name: 'asc' }],
  });
  return rows.map((r) => ({
    name: r.name,
    atsType: r.atsType,
    status: r.lastFetchStatus,
    streak: r.consecutiveFailures,
  }));
}
