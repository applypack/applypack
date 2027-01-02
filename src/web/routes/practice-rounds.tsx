/** @jsxImportSource hono/jsx */
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { prisma } from '../../db';
import { t } from '../../i18n/t';
import { interviewLanguage } from '../../interview/languages';
import { readQuestions } from '../../interview/prompts';
import { getInterviewPrep, lastInterviewLanguage } from '../../interview/store';
import { readSpans } from '../../practice/delivery';
import { sayNaturally } from '../../practice/natural-voice';
import { MIN_ANSWER_WORDS } from '../../practice/prompts';
import { skillsOf, warmUp } from '../../practice/progress';
import { isRound, planRound, roundMinutes, suggestRound } from '../../practice/rounds';
import { kindAsked, MAX_REAL_CHARS, ownQuestions, readQuestionLines } from '../../practice/real-questions';
import { readTurns } from '../../practice/session';
import { spokenLanguage } from '../../practice/spoken';
import { answerTo, deleteRound, endRound, getRound, keepTurn, deleteRealQuestion, listRealQuestions, listRealQuestionsElsewhere, saveRealQuestions, listAskedQuestions, listMarkedAnswers, listPracticeAnswers, listRounds, mendTurns, roundAsks, startRound, type StoredAnswer, type StoredRound } from '../../practice/store';
import { questionKeyOf } from '../../practice/view';
import { countWords } from '../../resume/prompts';
import { toStringArray } from '../../text-utils';
import { spendHint } from '../cost-hint';
import { clearFlashCookie, flashRedirect, parseFlashCookie } from '../flash';
import { once } from '../inflight';
import { jobHref } from '../job-tabs';
import { PracticeCallPage } from '../pages/practice-call';
import { PracticeReportPage } from '../pages/practice-report';
import type { RoundsProps } from '../pages/practice-rounds-card';
import { idParam } from '../params';
import { checkState } from '../practice-checks';
import { answerOf, answerPrivacy, beginCheck, loadSpeaking } from './practice';
import { loadVoice } from './practice-voice';

/*
 * A practice round (ADR 0072): started on a job's Interview tab, held on a
 * page of its own, and read as a report at the same address once it is over.
 */

export const practiceRoundsRoute = new Hono();

const ROUNDS_ANCHOR = 'rounds';

/** Starts a round for the job and answers with its page; `back` is where a second press of the same button lands. */
async function begin(c: Context, jobId: number, back: string): Promise<Response> {
  const form = await c.req.parseBody();
  const round = form.round;
  if (!Number.isFinite(jobId)) return c.text(t('http.badId'), 400);
  if (!isRound(round)) return c.text(t('http.noChoice'), 400);
  const minutes = roundMinutes(form.minutes);
  const [job, prep, answers, here, elsewhere] = await Promise.all([
    prisma.job.findUnique({ where: { id: jobId }, select: { id: true } }),
    getInterviewPrep(jobId),
    listPracticeAnswers(jobId),
    listRealQuestions(jobId),
    listRealQuestionsElsewhere(jobId),
  ]);
  if (!job) return c.text(t('http.notFound'), 404);
  const marked = round === 'warmup' ? await listMarkedAnswers() : [];
  // A warm-up asks for no language: it goes on in the one practised last that can be spoken.
  const language = spokenLanguage(form.language) ?? marked.map((a) => spokenLanguage(a.language)).filter((l) => l !== null).at(-1) ?? 'en';
  // Questions written in another language are not read out by this one's voice.
  const spoken = <T extends { language: string }>(rows: readonly T[]) => rows.filter((q) => q.language === language);
  const own = ownQuestions(spoken(here), prep && prep.language === language ? readQuestions(prep.questions) : [], spoken(elsewhere));
  const questions = round === 'warmup' ? warmUp(skillsOf(marked), await listAskedQuestions(), language) : planRound(round, minutes, own, new Set(answers.map((a) => a.questionKey)), language);
  // Everything practised was deleted since the page was drawn.
  if (questions.length === 0) return c.redirect(back, 303);
  const id = await once(`practice-round:${jobId}`, () => startRound({ jobId, round, minutes, language, questions }), () => null);
  return c.redirect(id === null ? back : `/practice/${id}`, 303);
}

practiceRoundsRoute.post('/jobs/:id/practice', (c) => {
  const jobId = idParam(c.req.param('id'));
  return begin(c, jobId, jobHref(jobId, 'interview', {}, ROUNDS_ANCHOR));
});

practiceRoundsRoute.post('/practice', async (c) => begin(c, idParam(String((await c.req.parseBody()).jobId ?? '')), '/practice'));

/** The round an address names, with what its pages and its checks need of the job. */
async function load(param: string): Promise<{ round: StoredRound; job: { title: string; description: string } } | null> {
  const id = idParam(param);
  const round = Number.isFinite(id) ? await getRound(id) : null;
  const job = round && (await prisma.job.findUnique({ where: { id: round.jobId }, select: { title: true, description: true } }));
  return round && job ? { round, job } : null;
}

/** An answer with enough in it to mark, that no check has marked. */
const unmarked = (answer: StoredAnswer): boolean => !answer.marks && countWords(answer.answer) >= MIN_ANSWER_WORDS;

function check(round: StoredRound, jobDescription: string, answers: readonly StoredAnswer[]): void {
  const language = interviewLanguage(round.language);
  if (!language) return;
  for (const answer of answers.filter(unmarked)) {
    const question = round.questions.find((q) => questionKeyOf(q.question) === answer.questionKey);
    if (question) beginCheck(answer, question, language, jobDescription);
  }
}

practiceRoundsRoute.get('/practice/:sid', async (c) => {
  const found = await load(c.req.param('sid'));
  if (!found) return c.text(t('http.notFound'), 404);
  const { round, job } = found;
  const flash = parseFlashCookie(c.req.header('cookie'));
  c.header('Set-Cookie', clearFlashCookie());
  // A copy the browser kept would ask a question that was answered since.
  c.header('Cache-Control', 'no-store');
  if (!round.endedAt) {
    const prep = await getInterviewPrep(round.jobId);
    const beside = prep?.language === round.language ? readQuestions(prep.questions).flatMap((q) => q.answer) : [];
    const speaking = await loadSpeaking(round.jobId, round.questions, round.language, beside);
    const terms = round.questions.map((q) => speaking?.terms.get(questionKeyOf(q.question)) ?? []);
    return c.html(<PracticeCallPage round={round} jobTitle={job.title} asked={roundAsks(round)} speech={speaking?.state ?? null} terms={terms} voice={await loadVoice()} privacy={await answerPrivacy()} flash={flash} />);
  }
  return c.html(<PracticeReportPage round={round} jobTitle={job.title} checks={new Map(round.answers.map((a) => [a.id, checkState(a.id)]))} canCheck={round.answers.some(unmarked)} flash={flash} />);
});

/** What the interviewer says now, in the natural voice (ADR 0073). The page names no words: only a round's own lines are ever said. */
practiceRoundsRoute.get('/practice/:sid/voice', async (c) => {
  const found = await load(c.req.param('sid'));
  const sound = found?.round.language === 'en' && (await sayNaturally(roundAsks(found.round).say, found.round.round));
  return sound ? c.body(sound, 200, { 'Content-Type': 'audio/wav', 'Cache-Control': 'no-store' }) : c.text(t('http.notFound'), 404);
});

const TurnSchema = z.object({
  topic: z.number().int().min(0),
  turn: z.number().int().min(0),
  text: z.string().nullable(),
  heard: z.string().nullable(),
  speech: z.unknown(),
  seconds: z.number().int().min(0).max(24 * 60 * 60),
});

practiceRoundsRoute.post('/practice/:sid/turns', async (c) => {
  const body = TurnSchema.safeParse(await c.req.json().catch(() => null));
  const text = body.success && body.data.text !== null ? answerOf(body.data.text) : null;
  if (!body.success || text === '') return c.json({ error: 'bad request' }, 400);
  const { topic, turn, seconds } = body.data;
  const heard = answerOf(body.data.heard);
  const speech = readSpans(body.data.speech);
  const sid = c.req.param('sid');
  // One answer at a time, the round read inside: two that land together would each be the first.
  const done = await once(
    `practice-turn:${sid}`,
    async () => {
      const found = await load(sid);
      return found ? { job: found.job, ...(await keepTurn(found.round, { topic, turn, text, spoken: heard && speech ? { heard, speech } : null, seconds })) } : 'gone';
    },
    () => null,
  );
  if (!done) return c.json({ error: 'busy' }, 409);
  if (done === 'gone' || (!done.kept && done.round.endedAt)) return c.json({ error: 'gone' }, 404);
  const answered = done.kept && done.round.topic > topic && answerTo(done.round, topic);
  // Marked while the round goes on, so the report is ready when it ends.
  if (answered) check(done.round, done.job.description, [answered]);
  return c.json({ ...roundAsks(done.round), kept: done.kept });
});

practiceRoundsRoute.post('/practice/:sid/end', async (c) => {
  const found = await load(c.req.param('sid'));
  if (!found) return c.text(t('http.notFound'), 404);
  const { round, job } = found;
  // Nothing was said: there is no round to keep, and no report to read.
  if (round.answers.length === 0) {
    await deleteRound(round.id);
    return flashRedirect(jobHref(round.jobId, 'interview', {}, ROUNDS_ANCHOR), 'ok', t('round.flash.nothingSaid'));
  }
  await endRound(round.id);
  check(round, job.description, round.answers);
  return c.redirect(`/practice/${round.id}`, 303);
});

/** Checks the answers that have no marks: no engine answered during the round, or the dashboard was restarted. */
practiceRoundsRoute.post('/practice/:sid/check', async (c) => {
  const found = await load(c.req.param('sid'));
  if (!found) return c.text(t('http.notFound'), 404);
  check(found.round, found.job.description, found.round.answers);
  return c.redirect(`/practice/${found.round.id}`, 303);
});

/** An answer the speech model misheard, put right and marked again. */
practiceRoundsRoute.post('/practice/:sid/answers/:answerId', async (c) => {
  const found = await load(c.req.param('sid'));
  const answer = found?.round.answers.find((a) => String(a.id) === c.req.param('answerId'));
  if (!found || !answer) return c.text(t('http.notFound'), 404);
  const back = `/practice/${found.round.id}#a-${answer.id}`;
  const form = await c.req.parseBody({ all: true });
  const mended = toStringArray(form.turn).map(answerOf);
  const said = readTurns(answer.turns)?.map((turn) => turn.text) ?? [answer.answer];
  if (checkState(answer.id) === 'checking' || said.every((text, i) => (mended[i] || text) === text)) return c.redirect(back, 303);
  check(found.round, found.job.description, [await mendTurns(answer, mended)]);
  return c.redirect(back, 303);
});

/** Whether a check of this round's answers is at work, for public/pack-tab.mjs. */
practiceRoundsRoute.get('/practice/:sid/state', async (c) => {
  const found = await load(c.req.param('sid'));
  if (!found) return c.json({ gone: true }, 404);
  const left = found.round.answers.filter((a) => checkState(a.id) === 'checking').length;
  return c.json({ busy: left > 0, line: left > 0 ? t('round.report.checking', { n: left }) : '', wait: t('practice.checkedUnsaved') });
});

practiceRoundsRoute.post('/practice/:sid/delete', async (c) => {
  const found = await load(c.req.param('sid'));
  if (!found) return c.text(t('http.notFound'), 404);
  await deleteRound(found.round.id);
  return flashRedirect(jobHref(found.round.jobId, 'interview', {}, ROUNDS_ANCHOR), 'ok', t('round.flash.deleted'));
});

/** What a real interview brought, written down on the Interview tab (ADR 0077). */
practiceRoundsRoute.post('/jobs/:id/real-questions', async (c) => {
  const id = idParam(c.req.param('id'));
  if (!Number.isFinite(id)) return c.text(t('http.badId'), 400);
  const form = await c.req.parseBody();
  const language = spokenLanguage(form.language);
  const round = form.round;
  if (!language || !isRound(round) || round === 'warmup') return c.text(t('http.noChoice'), 400);
  if (!(await prisma.job.findUnique({ where: { id }, select: { id: true } }))) return c.text(t('http.notFound'), 404);
  const back = jobHref(id, 'interview', {}, ROUNDS_ANCHOR);
  const questions = readQuestionLines(answerOf(form.questions).slice(0, MAX_REAL_CHARS));
  if (questions.length === 0) return flashRedirect(back, 'err', t('real.flash.none'));
  await saveRealQuestions(id, questions, kindAsked(round), language);
  return flashRedirect(back, 'ok', t('real.flash.saved', { n: questions.length }));
});

practiceRoundsRoute.post('/jobs/:id/real-questions/:question/delete', async (c) => {
  const [id, question] = [idParam(c.req.param('id')), idParam(c.req.param('question'))];
  if (!Number.isFinite(id) || !Number.isFinite(question)) return c.text(t('http.badId'), 400);
  await deleteRealQuestion(id, question);
  return flashRedirect(jobHref(id, 'interview', {}, ROUNDS_ANCHOR), 'ok', t('real.flash.deleted'));
});

/** What the Interview tab shows of a job's rounds. */
export async function loadRounds(job: { id: number; pipelineStage: string | null }, prepLanguage: string | null): Promise<RoundsProps> {
  const prepared = spokenLanguage(prepLanguage);
  const [last, real, rounds, costHint, privacy] = await Promise.all([lastInterviewLanguage(), listRealQuestions(job.id), listRounds(job.id), spendHint('practice-review'), answerPrivacy()]);
  return {
    jobId: job.id,
    real,
    rounds,
    suggested: suggestRound(job.pipelineStage, rounds.map((r) => r.round)),
    language: prepared ?? spokenLanguage(last) ?? 'en',
    prepared,
    costHint,
    privacy,
  };
}
