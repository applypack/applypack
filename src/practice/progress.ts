import type { PrepQuestion, QuestionKind } from '../interview/prompts';
import type { AnswerMarks } from './anchor';
import { commonQuestions } from './rounds';
import { partsFor, type PartKey } from './rubric';
import { cameLater, type Turns } from './session';
import type { Spoken } from './spoken';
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
const MAX_HABITS = 3;

export interface MarkedAnswer {
  id: number;
  jobId: number;
  sessionId: number | null;
  questionKey: string;
  turns: Turns | null;
  marks: AnswerMarks | null;
  /** Its round is still going on: there is no report of it to read. */
  open: boolean;
  createdAt: Date;
}

export interface Skill {
  part: PartKey;
  /** The latest answers that show it: how many, and in how many it was weak or came only after a follow-up. */
  of: number;
  weak: number;
  /** The latest of the weak ones there is a page to read on: a round still going on has no report. */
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
    if (before !== undefined && at - before < SAME_QUESTION_MS) continue;
    // Counted from the last try that counted: a question practised every day would never count again.
    tried.set(answer.questionKey, at);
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
      lastWeak: weak.filter((o) => !o.answer.open).at(-1)?.answer ?? null,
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

/** Kinds of question marked on the same parts: one line of a warm-up, or they would fill it together. */
const LINES: readonly (readonly QuestionKind[])[] = [['about_you', 'company'], ['behavioral'], ['technical']];

/**
 * Three common questions, two on what is due first and one between them on
 * what is due next, so they are mixed; of each, the one asked longest ago.
 * Empty while nothing was practised.
 */
export function warmUp(skills: readonly Skill[], asked: readonly Pick<MarkedAnswer, 'questionKey' | 'createdAt'>[], language: Spoken): PrepQuestion[] {
  const times = new Map<string, number>();
  for (const a of asked) times.set(a.questionKey, Math.max(times.get(a.questionKey) ?? 0, a.createdAt.getTime()));
  const lastAsked = (q: PrepQuestion) => times.get(questionKeyOf(q.question)) ?? 0;
  const [first, next] = LINES.flatMap((kinds) => {
    const own = skills.filter((s) => partsFor(kinds[0]!, false).includes(s.part));
    if (own.length === 0) return [];
    return [{ due: Math.min(...own.map((s) => s.due.getTime())), weak: Math.max(...own.map((s) => s.weak / s.of)), questions: kinds.flatMap((kind) => commonQuestions(kind, language)).sort((a, b) => lastAsked(a) - lastAsked(b)) }];
  }).sort((a, b) => a.due - b.due || b.weak - a.weak);
  if (!first) return [];
  const [one, two, three] = first.questions;
  return [one!, next?.questions[0] ?? three!, two!];
}
