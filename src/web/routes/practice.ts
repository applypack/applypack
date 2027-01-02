import { Hono } from 'hono';
import { AI_PROVIDER_LABELS } from '../../ai-engine';
import { prisma } from '../../db';
import { t } from '../../i18n/t';
import { DEFAULT_INTERVIEW_LANGUAGE, interviewLanguage, type InterviewLanguage } from '../../interview/languages';
import { readQuestions, type PrepQuestion } from '../../interview/prompts';
import { getInterviewPrep } from '../../interview/store';
import { logger } from '../../logger';
import { MAX_ANSWER_CHARS, MAX_OBJECTION_CHARS, MIN_ANSWER_WORDS } from '../../practice/prompts';
import { checkPracticeAnswer } from '../../practice/review';
import { readSpans } from '../../practice/delivery';
import { speechState } from '../../practice/speech-store';
import { spokenLanguage } from '../../practice/spoken';
import { deletePracticeAnswer, getPracticeAnswer, getRound, keepObjection, keepPracticeAnswer, listMendedAnswers, listPracticeAnswers, type StoredAnswer } from '../../practice/store';
import { learnedTerms, speechTerms } from '../../practice/terms';
import { bareQuestion } from '../../practice/rounds';
import { groupAttempts, questionKeyOf } from '../../practice/view';
import { countWords, readKeywords } from '../../resume/prompts';
import { effectiveKeywords } from '../../resume/keyword-overrides';
import { listMatchesForJob, listResumes } from '../../resume/store';
import { clipText, storableText } from '../../text-utils';
import { answeringEngine, spendHint } from '../cost-hint';
import { flashRedirect } from '../flash';
import { once } from '../inflight';
import { jobHref } from '../job-tabs';
import { answerHref, questionAnchor, type PracticeProps } from '../pages/practice-answer';
import { idParam } from '../params';
import { checkState, forgetCheck, jobChecking, startCheck } from '../practice-checks';

/*
 * Practice answers on a job's Interview tab (ADR 0070): the person answers a
 * prepared question, the answer is kept, and one call marks it. Nothing here
 * runs on a visit — a check is spent on a press.
 */

export const practiceRoute = new Hono();

const KEY_RE = /^[0-9a-f]{16}$/;

/** A hex key a form or an address names; null for anything else. */
export function questionKeyParam(v: unknown): string | null {
  return typeof v === 'string' && KEY_RE.test(v) ? v : null;
}

/** The tab, open at the question a form was sent from. */
function backTo(jobId: number, v: unknown): string {
  const key = questionKeyParam(v);
  return key ? jobHref(jobId, 'interview', { q: key }, questionAnchor(key)) : jobHref(jobId, 'interview');
}

/** The answer as it is kept: the textarea's line ends made one kind, nothing a column cannot hold, no more than a check reads. */
export function answerOf(v: unknown): string {
  return typeof v === 'string' ? clipText(storableText(v.replace(/\r\n?/g, '\n')).trim(), MAX_ANSWER_CHARS) : '';
}

/** Starts the one call that marks an answer, unless it is already at work. */
export function beginCheck(answer: StoredAnswer, question: PrepQuestion, language: InterviewLanguage, jobDescription: string): void {
  startCheck(answer.id, answer.jobId, () =>
    checkPracticeAnswer(answer, question, language, jobDescription).catch((err: unknown) => {
      logger.error({ err, jobId: answer.jobId, practiceAnswerId: answer.id }, 'practice: check failed');
      return false;
    }),
  );
}

practiceRoute.post('/jobs/:id/interview/answers', async (c) => {
  const id = idParam(c.req.param('id'));
  if (!Number.isFinite(id)) return c.text(t('http.badId'), 400);
  const form = await c.req.parseBody();
  const back = backTo(id, form.question);
  const [job, prep] = await Promise.all([prisma.job.findUnique({ where: { id }, select: { description: true } }), getInterviewPrep(id)]);
  if (!job) return c.text(t('http.notFound'), 404);
  const heard = answerOf(form.heard);
  const speech = readSpans(form.speech);
  const question = readQuestions(prep?.questions).find((q) => questionKeyOf(q.question) === form.question);
  if (!prep || !question) return flashRedirect(jobHref(id, 'interview'), 'err', t('practice.flash.questionGone'));
  const answer = answerOf(form.answer);
  const words = countWords(answer);
  if (words === 0) return flashRedirect(back, 'err', t('practice.tooShort', { n: MIN_ANSWER_WORDS }));

  const language = interviewLanguage(prep.language) ?? interviewLanguage(DEFAULT_INTERVIEW_LANGUAGE)!;
  const questionKey = questionKeyOf(question.question);
  // One press at a time a question: two that land together would each find no attempt and keep one (#799).
  const attempt = await once(
    `practice:${id}:${questionKey}`,
    () => keepPracticeAnswer({ jobId: id, questionKey, question: question.question, kind: question.kind, language: language.code, answer, spoken: heard && speech ? { heard, speech } : null }),
    () => null,
  );
  if (!attempt) return c.redirect(back, 303);
  // Kept all the same: words that were spoken are not asked for twice.
  if (words < MIN_ANSWER_WORDS) return flashRedirect(back, 'err', t('practice.tooShort', { n: MIN_ANSWER_WORDS }));
  // The same words, already marked: a second press, not a second answer.
  if (attempt.marks) return flashRedirect(back, 'warn', t('practice.flash.sameAnswer'));
  beginCheck(attempt, question, language, job.description);
  return c.redirect(back, 303);
});

/**
 * Whether a check of this job's answers is at work, for public/pack-tab.mjs:
 * the tab asks instead of reloading, so an answer being typed under another
 * question is never thrown away.
 */
practiceRoute.get('/jobs/:id/interview/answers/state', (c) => {
  const id = idParam(c.req.param('id'));
  if (!Number.isFinite(id)) return c.json({ gone: true }, 400);
  const busy = jobChecking(id);
  return c.json({ busy, line: busy ? t('practice.checking') : '', wait: t('practice.checkedUnsaved') });
});

practiceRoute.post('/jobs/:id/interview/answers/:answerId/delete', async (c) => {
  const id = idParam(c.req.param('id'));
  const answerId = idParam(c.req.param('answerId'));
  if (!Number.isFinite(id) || !Number.isFinite(answerId)) return c.text(t('http.badId'), 400);
  const form = await c.req.parseBody();
  await deletePracticeAnswer(id, answerId);
  forgetCheck(answerId);
  return flashRedirect(backTo(id, form.question), 'ok', t('practice.flash.deleted'));
});

/** The person says the marks are wrong and why: kept, and the answer is checked again with it in sight. */
practiceRoute.post('/practice/answers/:id/objection', async (c) => {
  const id = idParam(c.req.param('id'));
  if (!Number.isFinite(id)) return c.text(t('http.badId'), 400);
  const form = await c.req.parseBody();
  const objection = clipText(answerOf(form.objection), MAX_OBJECTION_CHARS);
  if (!objection) return c.text(t('http.noChoice'), 400);
  const answer = await getPracticeAnswer(id);
  if (!answer) return c.text(t('http.notFound'), 404);
  const round = answer.sessionId === null ? null : await getRound(answer.sessionId);
  const back = answerHref({ ...answer, open: round?.endedAt === null });
  if (checkState(id) === 'checking') return c.redirect(back, 303);
  const kept = await keepObjection(id, objection);
  if (!(await answeringEngine('practice-review'))) return flashRedirect(back, 'err', t('practice.objection.noEngine'));
  const [prep, job] = await Promise.all([getInterviewPrep(answer.jobId), prisma.job.findUnique({ where: { id: answer.jobId }, select: { description: true } })]);
  const question = [...(round?.questions ?? []), ...readQuestions(prep?.questions)].find((q) => questionKeyOf(q.question) === answer.questionKey) ?? bareQuestion(answer);
  if (kept && job) beginCheck(kept, question, interviewLanguage(answer.language) ?? interviewLanguage(DEFAULT_INTERVIEW_LANGUAGE)!, job.description);
  return c.redirect(back, 303);
});

/**
 * The speech model's state, and the words it is told to expect under each
 * question. `beside` holds points prepared for the job's other questions: a
 * common question has none of its own, and the same work comes up in it.
 */
export async function loadSpeaking(jobId: number, questions: readonly PrepQuestion[], language: string | null, beside: readonly string[] = []): Promise<PracticeProps['speaking']> {
  const spoken = spokenLanguage(language);
  if (!spoken || questions.length === 0) return null;
  const [state, matches, resumes, mended] = await Promise.all([speechState(), listMatchesForJob(jobId), listResumes(), listMendedAnswers()]);
  const learned = learnedTerms(mended);
  const keywords = effectiveKeywords(readKeywords(matches[0]?.keywords)).map((k) => k.term);
  const skills = resumes.flatMap((r) => r.skills);
  return { state, language: spoken, terms: new Map(questions.map((q) => [questionKeyOf(q.question), speechTerms({ question: q.question, points: [...q.answer, ...beside], learned, keywords, skills, language: spoken })])) };
}

/** Where the words of an answer go when it is checked: said before the press, not after. Empty while no engine is available. */
export async function answerPrivacy(): Promise<string> {
  const engine = await answeringEngine('practice-review');
  if (!engine) return '';
  return engine.billing === 'local' ? t('practice.privacy.local') : t('practice.privacy.sent', { engine: AI_PROVIDER_LABELS[engine.id] });
}

/** What the Interview tab shows of the practice answers; no call is spent to render it. */
export async function loadPractice(jobId: number, questions: readonly PrepQuestion[], language: string | null, open: string | null): Promise<PracticeProps> {
  const [stored, costHint, privacy, speaking] = await Promise.all([
    listPracticeAnswers(jobId),
    spendHint('practice-review'),
    answerPrivacy(),
    loadSpeaking(jobId, questions, language),
  ]);
  // An answer of a round nothing has marked is still that round's: its report offers the check.
  const answers = stored.filter((a) => a.sessionId === null || a.marks);
  const checks = new Map(answers.map((a) => [a.id, checkState(a.id)] as const));
  const groups = groupAttempts(questions, answers);
  return {
    jobId,
    ...groups,
    checks,
    // Only a check the tab draws a line for: the poller writes into that line.
    busy: [...groups.byQuestion.values()].some(([latest]) => latest !== undefined && checks.get(latest.id) === 'checking'),
    speaking,
    open,
    costHint,
    privacy,
  };
}
