import { Prisma, type PracticeAnswer, type PracticeSession, type RealQuestion } from '@prisma/client';
import { prisma } from '../db';
import { readQuestions, type PrepQuestion, type QuestionKind } from '../interview/prompts';
import { readMarks, type AnswerMarks } from './anchor';
import { readSpans, type SpeechSpans } from './delivery';
import { isRound, type Round, type RoundMinutes } from './rounds';
import { askedNow, joinSpans, pendingFollowup, readTurns, wordsSaid, type Asked, type Turns } from './session';
import { spokenLanguage, type Spoken } from './spoken';
import { questionKeyOf, type Attempt } from './view';

/* The only file that touches `practice_answer` (ADR 0070), `practice_session` (ADR 0072) and `real_question` (ADR 0077). */

export interface StoredAnswer extends Attempt {
  jobId: number;
}

function toAnswer(row: PracticeAnswer): StoredAnswer {
  return { ...row, marks: readMarks(row.marks), speech: readSpans(row.speech), turns: readTurns(row.turns) };
}

/** Every answer practised on this job's questions, in its rounds too, newest first. */
export async function listPracticeAnswers(jobId: number): Promise<StoredAnswer[]> {
  const rows = await prisma.practiceAnswer.findMany({ where: { jobId }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] });
  return rows.map(toAnswer);
}

/** Every marked answer of every job, oldest first: what progress.ts reads. `open`: its round is still going on. */
export async function listMarkedAnswers(): Promise<(StoredAnswer & { open: boolean })[]> {
  const rows = await prisma.practiceAnswer.findMany({ where: { marks: { not: Prisma.DbNull } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], include: { session: { select: { endedAt: true } } } });
  return rows.map(({ session, ...row }) => ({ ...toAnswer(row), open: session?.endedAt === null }));
}

/** When each question was answered, marked or not. */
export function listAskedQuestions(): Promise<{ questionKey: string; createdAt: Date }[]> {
  return prisma.practiceAnswer.findMany({ select: { questionKey: true, createdAt: true } });
}

const MENDED_READ = 50;

/** The latest spoken answers, as they were heard and as the person left them. */
export async function listMendedAnswers(): Promise<{ heard: string; answer: string }[]> {
  const rows = await prisma.practiceAnswer.findMany({ where: { heard: { not: null } }, orderBy: { id: 'desc' }, take: MENDED_READ, select: { heard: true, answer: true } });
  return rows.flatMap(({ heard, answer }) => (heard === null || heard === answer ? [] : [{ heard, answer }]));
}

/** What the person said last of a check of this question; null when nothing. */
export async function latestObjection(jobId: number, questionKey: string): Promise<string | null> {
  const row = await prisma.practiceAnswer.findFirst({ where: { jobId, questionKey, objection: { not: null } }, orderBy: { id: 'desc' }, select: { objection: true } });
  return row?.objection ?? null;
}

export async function getPracticeAnswer(id: number): Promise<StoredAnswer | null> {
  const row = await prisma.practiceAnswer.findUnique({ where: { id } });
  return row && toAnswer(row);
}

/** The person says the marks are wrong: kept beside them, and a check that answers replaces them. Null when the answer is gone. */
export async function keepObjection(id: number, objection: string): Promise<StoredAnswer | null> {
  const { count } = await prisma.practiceAnswer.updateMany({ where: { id }, data: { objection } });
  return count > 0 ? getPracticeAnswer(id) : null;
}

/**
 * The attempt these words are. The question's latest attempt when it reads
 * exactly so — a second press, or a check asked again after one that failed.
 * When that attempt was never marked its words are replaced: an answer no
 * check has read is a draft, not a try to keep beside the next. Else a new
 * row. An answer given in a round is that round's and is never replaced.
 * "Latest" is what the tab shows as the latest: a round's answer once marked.
 */
export async function keepPracticeAnswer(input: {
  jobId: number;
  questionKey: string;
  question: string;
  kind: QuestionKind;
  language: string;
  answer: string;
  /** A spoken answer: what the speech model wrote, and when there was speech. */
  spoken: { heard: string; speech: SpeechSpans } | null;
}): Promise<StoredAnswer> {
  const { spoken, ...typed } = input;
  const { jobId, questionKey, answer } = typed;
  const how = { heard: spoken?.heard ?? null, speech: spoken?.speech ?? Prisma.DbNull };
  const latest = await prisma.practiceAnswer.findFirst({ where: { jobId, questionKey, OR: [{ sessionId: null }, { marks: { not: Prisma.DbNull } }] }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] });
  if (latest?.answer === answer) return toAnswer(latest);
  if (latest && latest.marks === null) return toAnswer(await prisma.practiceAnswer.update({ where: { id: latest.id }, data: { answer, ...how, createdAt: new Date() } }));
  return toAnswer(await prisma.practiceAnswer.create({ data: { ...typed, ...how } }));
}

/** False when the attempt was deleted, or its words were changed, while the check ran: marks belong to the words they read. */
export async function savePracticeMarks(attempt: { id: number; answer: string }, marks: AnswerMarks, model: string, promptVersion: number): Promise<boolean> {
  const { count } = await prisma.practiceAnswer.updateMany({
    where: { id: attempt.id, answer: attempt.answer },
    data: { marks: marks as unknown as Prisma.InputJsonValue, model, promptVersion, checkedAt: new Date() },
  });
  return count > 0;
}

export async function deletePracticeAnswer(jobId: number, id: number): Promise<void> {
  await prisma.practiceAnswer.deleteMany({ where: { id, jobId } });
}

/** A round as it is stored, with its answers in the order they were given. */
export interface StoredRound {
  id: number;
  jobId: number;
  round: Round;
  minutes: number;
  language: Spoken;
  questions: PrepQuestion[];
  topic: number;
  seconds: number;
  endedAt: Date | null;
  createdAt: Date;
  answers: StoredAnswer[];
}

const JOB_NAME = { title: true, employer: true, company: { select: { name: true, atsType: true } } } as const satisfies Prisma.JobSelect;
export type JobName = Prisma.JobGetPayload<{ select: typeof JOB_NAME }>;

const WITH_ANSWERS = { answers: { orderBy: { id: 'asc' } } } as const satisfies Prisma.PracticeSessionInclude;

function toRound(row: PracticeSession & { answers: PracticeAnswer[] }): StoredRound {
  return { ...row, round: isRound(row.round) ? row.round : 'behavioral', language: spokenLanguage(row.language) ?? 'en', questions: readQuestions(row.questions), answers: row.answers.map(toAnswer) };
}

/** A job's rounds, newest first. */
export async function listRounds(jobId: number): Promise<StoredRound[]> {
  const rows = await prisma.practiceSession.findMany({ where: { jobId }, orderBy: { id: 'desc' }, include: WITH_ANSWERS });
  return rows.map(toRound);
}

/** The latest rounds of every job, newest first, each with its job. */
export async function listRecentRounds(take?: number): Promise<(StoredRound & { job: JobName })[]> {
  const rows = await prisma.practiceSession.findMany({ orderBy: { id: 'desc' }, take, include: { ...WITH_ANSWERS, job: { select: JOB_NAME } } });
  return rows.map((row) => ({ ...toRound(row), job: row.job }));
}

/** Every answer written outside a round, newest first, each with its job. */
export async function listSingleAnswers(): Promise<(StoredAnswer & { job: JobName })[]> {
  const rows = await prisma.practiceAnswer.findMany({ where: { sessionId: null }, orderBy: { id: 'desc' }, include: { job: { select: JOB_NAME } } });
  return rows.map((row) => ({ ...toAnswer(row), job: row.job }));
}

/** Everything practised, for every job. Notes and prepared questions are not practice. */
export async function deleteAllPractice(): Promise<void> {
  await prisma.$transaction([prisma.practiceAnswer.deleteMany(), prisma.practiceSession.deleteMany()]);
}

export async function getRound(id: number): Promise<StoredRound | null> {
  const row = await prisma.practiceSession.findUnique({ where: { id }, include: WITH_ANSWERS });
  return row && toRound(row);
}

export async function startRound(input: { jobId: number; round: Round; minutes: RoundMinutes; language: Spoken; questions: readonly PrepQuestion[] }): Promise<number> {
  // One opened and left before anything was said has nothing to go on with.
  await prisma.practiceSession.deleteMany({ where: { jobId: input.jobId, endedAt: null, answers: { none: {} } } });
  const row = await prisma.practiceSession.create({ data: { ...input, questions: input.questions as unknown as Prisma.InputJsonValue }, select: { id: true } });
  return row.id;
}

/** What was said to the question a round is at, if anything. */
export function answerTo(round: StoredRound, topic: number): StoredAnswer | null {
  const question = round.questions[topic];
  const key = question && questionKeyOf(question.question);
  return round.answers.find((a) => a.questionKey === key) ?? null;
}

export function roundAsks(round: StoredRound): Asked {
  return askedNow({ round: round.round, language: round.language, questions: round.questions, topic: round.topic, turns: answerTo(round, round.topic)?.turns ?? null });
}

export interface TurnInput {
  topic: number;
  turn: number;
  /** Null when the question was skipped. */
  text: string | null;
  /** What the speech model wrote of it, and when there was speech; null for a typed one. */
  spoken: { heard: string; speech: SpeechSpans } | null;
  /** How long the round has lasted, as the page counted. */
  seconds: number;
}

/**
 * One answer of a round, kept, and the round moved to what comes next. An
 * answer for a place the round is no longer at — sent twice, or from a second
 * window — changes nothing, and `kept` is false unless these very words are
 * already there. Past its minutes a round asks no new question.
 */
export async function keepTurn(round: StoredRound, input: TurnInput): Promise<{ round: StoredRound; kept: boolean }> {
  const asks = roundAsks(round);
  const question = round.questions[round.topic];
  if (round.endedAt || !question || input.topic !== asks.topic || input.turn !== asks.turn) {
    return { round, kept: input.text === null || answerTo(round, input.topic)?.turns?.[input.turn]?.text === input.text };
  }
  const before = answerTo(round, round.topic);
  let done = input.text === null;
  const writes: Prisma.PrismaPromise<unknown>[] = [];
  if (input.text !== null) {
    const asked = before?.turns ? pendingFollowup(question, before.turns, round.language) : null;
    const turns: Turns = [...(before?.turns ?? []), { asked, text: input.text }];
    const speech = joinSpans(before?.speech ?? null, input.spoken?.speech ?? null);
    // Only the words that were spoken: the pace is counted from them.
    const heard = [before?.heard, input.spoken?.heard].filter(Boolean).join('\n\n');
    const data = { answer: wordsSaid(turns), turns, heard: heard || null, speech: speech ?? Prisma.DbNull };
    writes.push(
      before
        ? prisma.practiceAnswer.update({ where: { id: before.id }, data })
        : prisma.practiceAnswer.create({
            data: { ...data, jobId: round.jobId, sessionId: round.id, questionKey: questionKeyOf(question.question), question: question.question, kind: question.kind, language: round.language },
          }),
    );
    done = pendingFollowup(question, turns, round.language) === null;
  }
  const seconds = Math.max(round.seconds, input.seconds);
  const topic = !done ? round.topic : seconds >= round.minutes * 60 ? round.questions.length : round.topic + 1;
  const over = topic >= round.questions.length;
  writes.push(prisma.practiceSession.update({ where: { id: round.id }, data: { topic, seconds, endedAt: over ? new Date() : undefined } }));
  await prisma.$transaction(writes);
  return { round: (await getRound(round.id)) ?? round, kept: true };
}

export async function endRound(id: number): Promise<void> {
  await prisma.practiceSession.updateMany({ where: { id, endedAt: null }, data: { endedAt: new Date() } });
}

export async function deleteRound(id: number): Promise<void> {
  await prisma.practiceSession.deleteMany({ where: { id } });
}

/** An answer of a round with its words put right, turn by turn: the marks that read the old ones go. */
export async function mendTurns(answer: StoredAnswer, texts: readonly string[]): Promise<StoredAnswer> {
  const turns = (answer.turns ?? [{ asked: null, text: answer.answer }]).map((turn, i) => ({ ...turn, text: texts[i] || turn.text }));
  const row = await prisma.practiceAnswer.update({
    where: { id: answer.id },
    data: { turns, answer: wordsSaid(turns), marks: Prisma.DbNull, model: null, promptVersion: null, checkedAt: null },
  });
  return toAnswer(row);
}

/** The questions a real interview for this job brought, in the order they were written down. */
export function listRealQuestions(jobId: number): Promise<RealQuestion[]> {
  return prisma.realQuestion.findMany({ where: { jobId }, orderBy: { id: 'asc' } });
}

/** The ones other jobs brought, newest first. */
export function listRealQuestionsElsewhere(jobId: number): Promise<RealQuestion[]> {
  return prisma.realQuestion.findMany({ where: { jobId: { not: jobId } }, orderBy: { id: 'desc' } });
}

/** How many of them were new. */
export async function saveRealQuestions(jobId: number, questions: readonly string[], kind: QuestionKind, language: Spoken): Promise<number> {
  const { count } = await prisma.realQuestion.createMany({ data: questions.map((question) => ({ jobId, questionKey: questionKeyOf(question), question, kind, language })), skipDuplicates: true });
  return count;
}

export async function deleteRealQuestion(jobId: number, id: number): Promise<void> {
  await prisma.realQuestion.deleteMany({ where: { id, jobId } });
}
