import { QUESTION_KINDS, type PrepQuestion } from '../interview/prompts';
import type { AnswerMarks } from './anchor';
import { commonQuestions } from './rounds';
import { partsFor, type PartKey } from './rubric';
import { cameLater, type Turns } from './session';
import { questionKeyOf } from './view';

/*
 * What the answers say about the person's skills (ADR 0075). Pure, and
 * worked out from the stored marks each time it is read: nothing about a
 * person is kept as a verdict, so a deleted answer or a mark put right
 * changes it by itself. A skill is a part an answer is marked on.
 */

/** Fewer answers than this name no habit. */
const ENOUGH = 3;
/** The answers a habit is counted over: what was hard last spring is not a habit now. */
const RECENT = 10;
/** The same question again within this long is a second try at it, and shows no skill. */
const SAME_QUESTION_MS = 7 * 86_400_000;
/** Days until a skill is asked for again; two good answers running move it a step on, a weak one back to the first. */
const LADDER_DAYS = [1, 3, 7, 14, 30] as const;
const WARM_UP_QUESTIONS = 3;
const MAX_HABITS = 3;

export interface MarkedAnswer {
  id: number;
  jobId: number;
  sessionId: number | null;
  questionKey: string;
  turns: Turns | null;
  marks: AnswerMarks | null;
  createdAt: Date;
}

export interface Skill {
  part: PartKey;
  /** The latest answers that show it: how many, and in how many it was weak or came only after a follow-up. */
  of: number;
  weak: number;
  lastWeak: MarkedAnswer | null;
  due: Date;
}

export function skillsOf(answers: readonly MarkedAnswer[]): Skill[] {
  const seen = new Map<PartKey, { held: boolean; answer: MarkedAnswer }[]>();
  const tried = new Map<string, number>();
  for (const answer of [...answers].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id - b.id)) {
    if (!answer.marks) continue;
    const at = answer.createdAt.getTime();
    const before = tried.get(answer.questionKey);
    tried.set(answer.questionKey, at);
    if (before !== undefined && at - before < SAME_QUESTION_MS) continue;
    for (const { part, level, quote } of answer.marks.parts) {
      // A level with no words behind it is not shown to the person, and says nothing here.
      if (level === null) continue;
      seen.set(part, [...(seen.get(part) ?? []), { held: level >= 2 && !cameLater(quote, answer.turns), answer }]);
    }
  }
  return [...seen].map(([part, all]) => {
    const recent = all.slice(-RECENT);
    const weak = recent.filter((o) => !o.held);
    let step = 0;
    let running = 0;
    for (const { held } of all) {
      running = held ? running + 1 : 0;
      if (!held) step = 0;
      else if (running % 2 === 0) step = Math.min(step + 1, LADDER_DAYS.length - 1);
    }
    return {
      part,
      of: recent.length,
      weak: weak.length,
      lastWeak: weak.at(-1)?.answer ?? null,
      due: new Date(all.at(-1)!.answer.createdAt.getTime() + LADDER_DAYS[step]! * 86_400_000),
    };
  });
}

/** What keeps coming out weak, worst first, and what holds. A skill with too few answers behind it is in neither. */
export function habitsOf(skills: readonly Skill[]): { weak: Skill[]; holds: Skill[] } {
  const known = skills.filter((s) => s.of >= ENOUGH);
  const isWeak = (s: Skill) => s.weak * 2 >= s.of;
  return {
    weak: known.filter(isWeak).sort((a, b) => b.weak / b.of - a.weak / a.of || b.of - a.of).slice(0, MAX_HABITS),
    holds: known.filter((s) => !isWeak(s)),
  };
}

/**
 * Three common questions on what is due first, a kind of question at a time
 * so they are mixed; of one kind, the one asked longest ago. Empty while
 * nothing was practised.
 */
export function warmUp(skills: readonly Skill[], answers: readonly Pick<MarkedAnswer, 'questionKey' | 'createdAt'>[]): PrepQuestion[] {
  const asked = new Map<string, number>();
  for (const a of answers) asked.set(a.questionKey, Math.max(asked.get(a.questionKey) ?? 0, a.createdAt.getTime()));
  const lastAsked = (q: PrepQuestion) => asked.get(questionKeyOf(q.question)) ?? 0;
  const lines = QUESTION_KINDS.flatMap((kind) => {
    const due = skills.filter((s) => partsFor(kind, false).includes(s.part)).map((s) => s.due.getTime());
    const questions = commonQuestions(kind).sort((a, b) => lastAsked(a) - lastAsked(b));
    return due.length > 0 && questions.length > 0 ? [{ due: Math.min(...due), questions }] : [];
  }).sort((a, b) => a.due - b.due);
  const out: PrepQuestion[] = [];
  while (out.length < WARM_UP_QUESTIONS) {
    const next = lines.flatMap(({ questions }) => questions.splice(0, 1));
    if (next.length === 0) break;
    out.push(...next);
  }
  return out.slice(0, WARM_UP_QUESTIONS);
}
