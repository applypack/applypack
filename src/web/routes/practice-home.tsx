/** @jsxImportSource hono/jsx */
import { Hono } from 'hono';
import { prisma } from '../../db';
import { companyForPage } from '../../employer';
import { t } from '../../i18n/t';
import { withLocale } from '../../i18n/locale';
import { lastInterviewLanguage } from '../../interview/store';
import { isRound } from '../../practice/rounds';
import { spokenLanguage } from '../../practice/spoken';
import { habitsOf, skillsOf } from '../../practice/progress';
import { deleteAllPractice, listMarkedAnswers, listRecentRounds, listSingleAnswers, type JobName } from '../../practice/store';
import { dayIn } from '../../zoned-day';
import { spendHint } from '../cost-hint';
import { displayZone } from '../display-zone';
import { contentDisposition } from '../../resume/draft-document';
import { clearFlashCookie, flashRedirect, parseFlashCookie } from '../flash';
import { PracticeHomePage } from '../pages/practice-home';
import { practiceMarkdown } from '../practice-export';
import { rankPracticeJobs, type PracticeJob } from '../practice-jobs';
import { answerPrivacy } from './practice';

/* Practice, from the menu (ADR 0074): start a round for any job, read the ones held, take the lot away or delete it. */

export const practiceHomeRoute = new Hono();

/** As many as somebody looks through; any other job starts from its own page. */
const JOBS_OFFERED = 40;
const ROUNDS_SHOWN = 20;

const nameOf = (job: JobName): string => `${job.title} — ${companyForPage(job.employer, job.company)}`;

async function loadJobs(): Promise<(PracticeJob & { language: string | null })[]> {
  const select = {
    id: true,
    title: true,
    employer: true,
    pipelineStage: true,
    company: { select: { name: true, atsType: true } },
    interviewPrep: { select: { language: true } },
    practiceSessions: { select: { round: true, createdAt: true }, orderBy: { id: 'desc' as const } },
  };
  const theirs = { OR: [{ pipelineStage: { not: null } }, { interviewPrep: { isNot: null } }, { practiceSessions: { some: {} } }, { status: { in: ['APPLIED' as const, 'SAVED' as const] } }] };
  const own = await prisma.job.findMany({ where: { forScreening: false, ...theirs }, orderBy: { fetchedAt: 'desc' }, select });
  const best = await prisma.job.findMany({
    where: { forScreening: false, status: { in: ['NEW', 'ALERTED'] }, id: { notIn: own.map((j) => j.id) } },
    orderBy: [{ fitScore: { sort: 'desc', nulls: 'last' } }, { fetchedAt: 'desc' }],
    take: Math.max(0, JOBS_OFFERED - own.length),
    select,
  });
  // Cut after they are ranked: an old job at an interview stage comes before newer ones that are only saved.
  return rankPracticeJobs(
    [...own, ...best].map((job) => ({
      id: job.id,
      name: nameOf(job),
      stage: job.pipelineStage,
      prepared: job.interviewPrep !== null,
      language: job.interviewPrep?.language ?? null,
      practisedAt: job.practiceSessions[0]?.createdAt ?? null,
      held: job.practiceSessions.map((s) => s.round).filter(isRound),
    })),
  ).slice(0, JOBS_OFFERED);
}

practiceHomeRoute.get('/practice', async (c) => {
  const flash = parseFlashCookie(c.req.header('cookie'));
  c.header('Set-Cookie', clearFlashCookie());
  const [jobs, last, marked, rounds, single, costHint, privacy] = await Promise.all([loadJobs(), lastInterviewLanguage(), listMarkedAnswers(), listRecentRounds(ROUNDS_SHOWN), prisma.practiceAnswer.count({ where: { sessionId: null } }), spendHint('practice-review'), answerPrivacy()]);
  return c.html(
    <PracticeHomePage jobs={jobs} language={spokenLanguage(jobs[0]?.language) ?? spokenLanguage(last) ?? 'en'} habits={habitsOf(skillsOf(marked))} rounds={rounds.map((round) => ({ ...round, jobName: nameOf(round.job) }))} anything={rounds.length > 0 || single > 0} costHint={costHint} privacy={privacy} flash={flash} />,
  );
});

practiceHomeRoute.get('/practice/export.md', async (c) => {
  const now = new Date();
  const body = await withLocale('en', async () => {
    const [rounds, single] = await Promise.all([listRecentRounds(), listSingleAnswers()]);
    return practiceMarkdown(
      rounds.map((round) => ({ ...round, job: nameOf(round.job) })),
      single.map((answer) => ({ ...answer, job: nameOf(answer.job) })),
      displayZone(),
      now,
    );
  });
  return c.body(body, 200, { 'Content-Type': 'text/markdown; charset=utf-8', 'Content-Disposition': contentDisposition(`interview-practice-${dayIn(now, displayZone())}.md`) });
});

practiceHomeRoute.post('/practice/delete', async () => {
  await deleteAllPractice();
  return flashRedirect('/practice', 'ok', t('practice.home.deleted'));
});
