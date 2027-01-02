import type { Prisma } from '@prisma/client';
import { prisma } from '../db';
import type { QuestionKind } from '../interview/prompts';
import { readMarks, type AnswerMarks } from './anchor';
import type { Attempt } from './view';

/* The only file that touches `practice_answer` (ADR 0070). */

export interface StoredAnswer extends Attempt {
  jobId: number;
}

type Row = Awaited<ReturnType<typeof prisma.practiceAnswer.findFirstOrThrow>>;

function toAnswer(row: Row): StoredAnswer {
  return { ...row, marks: readMarks(row.marks) };
}

/** Every answer practised on this job's questions, newest first. */
export async function listPracticeAnswers(jobId: number): Promise<StoredAnswer[]> {
  const rows = await prisma.practiceAnswer.findMany({ where: { jobId }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] });
  return rows.map(toAnswer);
}

/**
 * The attempt these words are: the question's latest one when it reads
 * exactly so — a second press, or a check asked again after one that failed —
 * else a new row.
 */
export async function keepPracticeAnswer(input: {
  jobId: number;
  questionKey: string;
  question: string;
  kind: QuestionKind;
  language: string;
  answer: string;
}): Promise<StoredAnswer> {
  const { jobId, questionKey, answer } = input;
  const latest = await prisma.practiceAnswer.findFirst({ where: { jobId, questionKey }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] });
  return toAnswer(latest?.answer === answer ? latest : await prisma.practiceAnswer.create({ data: input }));
}

/** False when the attempt was deleted while its check ran. */
export async function savePracticeMarks(id: number, marks: AnswerMarks, model: string, promptVersion: number): Promise<boolean> {
  const { count } = await prisma.practiceAnswer.updateMany({
    where: { id },
    data: { marks: marks as unknown as Prisma.InputJsonValue, model, promptVersion, checkedAt: new Date() },
  });
  return count > 0;
}

export async function deletePracticeAnswer(jobId: number, id: number): Promise<void> {
  await prisma.practiceAnswer.deleteMany({ where: { id, jobId } });
}
