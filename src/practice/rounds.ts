import { QUESTION_KINDS, type PrepQuestion, type QuestionKind } from '../interview/prompts';
import type { Spoken } from './spoken';
import { questionKeyOf } from './view';

/*
 * What a practice round asks (ADR 0072). Pure. The job's own prepared
 * questions come first, the ones nobody has practised before the rest; the
 * list below fills a round when there are too few, so a round can start on
 * a job nothing was prepared for. The interviewer's words are in the
 * language of the interview and are not translated.
 */

/** The interviews a person picks from. */
export const INTERVIEWS = ['recruiter', 'behavioral', 'technical'] as const;
export type Interview = (typeof INTERVIEWS)[number];
/** And the one put together for them (progress.ts:warmUp). */
export type Round = Interview | 'warmup';

export const ROUND_MINUTES = [5, 10, 20] as const;
export type RoundMinutes = (typeof ROUND_MINUTES)[number];
export const DEFAULT_MINUTES: RoundMinutes = 10;

/** A question with its follow-ups takes about this long. */
const MINUTES_A_QUESTION = 2.5;

const KINDS: Record<Interview, readonly QuestionKind[]> = {
  recruiter: ['about_you', 'company'],
  behavioral: ['behavioral'],
  technical: ['technical'],
};

type Stock = Record<Interview, readonly (readonly [QuestionKind, string])[]>;

const STOCK: Record<Spoken, Stock> = {
  en: {
    recruiter: [
      ['about_you', 'Tell me about yourself and what you are doing now.'],
      ['company', 'What made you interested in this role?'],
      ['about_you', 'Why are you looking for a change now?'],
      ['about_you', 'Which of your recent projects is closest to this job?'],
      ['company', 'What do you know about us, and what would you like to know?'],
      ['about_you', 'What are you best at, and how would your team know it?'],
      ['about_you', 'What kind of work do you want less of?'],
      ['company', 'What would you want to have done here in your first three months?'],
    ],
    behavioral: [
      ['behavioral', 'Tell me about a time something you shipped went wrong. What did you do?'],
      ['behavioral', 'Tell me about a disagreement with a colleague about how to do the work.'],
      ['behavioral', 'Describe a time you had too much to do and not enough time.'],
      ['behavioral', 'Tell me about something you improved that nobody asked you to improve.'],
      ['behavioral', 'Tell me about a decision you would make differently today.'],
      ['behavioral', 'Describe a time you had to learn something quickly to finish a task.'],
      ['behavioral', 'Tell me about a time you had to change somebody’s mind.'],
      ['behavioral', 'Tell me about feedback that was hard to hear. What happened next?'],
    ],
    technical: [
      ['technical', 'Take a system you know well. How does it work, from the request coming in to the answer going out?'],
      ['technical', 'Tell me about a technical choice you made recently. What else did you consider?'],
      ['technical', 'How do you find out why something is slow?'],
      ['technical', 'How do you decide what to test and what not to test?'],
      ['technical', 'How do you release a change that could break something for users?'],
      ['technical', 'Tell me about the hardest bug you have found. How did you find it?'],
      ['technical', 'How do you keep data correct when two things change it at once?'],
      ['technical', 'What would you look at first in a code base you have never seen?'],
    ],
  },
  uk: {
    recruiter: [
      ['about_you', 'Розкажіть про себе і про те, чим займаєтеся зараз.'],
      ['company', 'Чим вас зацікавила ця роль?'],
      ['about_you', 'Чому ви вирішили змінити роботу саме зараз?'],
      ['about_you', 'Який із ваших недавніх проєктів найближчий до цієї роботи?'],
      ['company', 'Що ви знаєте про нас і що хотіли б дізнатися?'],
      ['about_you', 'Що у вас виходить найкраще і з чого це видно вашій команді?'],
      ['about_you', 'Якої роботи вам хотілося б менше?'],
      ['company', 'Що ви хотіли б зробити тут за перші три місяці?'],
    ],
    behavioral: [
      ['behavioral', 'Розкажіть про випадок, коли після вашого релізу щось пішло не так. Що ви зробили?'],
      ['behavioral', 'Розкажіть про випадок, коли ви не погоджувалися з колегою щодо того, як виконати роботу.'],
      ['behavioral', 'Опишіть ситуацію, коли роботи було забагато, а часу замало.'],
      ['behavioral', 'Розкажіть, що ви покращили, хоча про це ніхто не просив.'],
      ['behavioral', 'Розкажіть про рішення, яке сьогодні ви прийняли б інакше.'],
      ['behavioral', 'Опишіть випадок, коли довелося швидко чогось навчитися, щоб закінчити завдання.'],
      ['behavioral', 'Розкажіть, як вам довелося когось переконувати.'],
      ['behavioral', 'Розкажіть про критику, яку було важко почути. Що було далі?'],
    ],
    technical: [
      ['technical', 'Візьміть систему, яку добре знаєте. Як вона працює, від запиту на вході до відповіді на виході?'],
      ['technical', 'Розкажіть про недавнє технічне рішення. Які ще варіанти ви розглядали?'],
      ['technical', 'Як ви з’ясовуєте, чому щось працює повільно?'],
      ['technical', 'Як ви вирішуєте, що тестувати, а що ні?'],
      ['technical', 'Як ви випускаєте зміну, яка може щось зламати користувачам?'],
      ['technical', 'Розкажіть про найскладніший баг, який вам траплявся. Як ви його знайшли?'],
      ['technical', 'Як ви забезпечуєте коректність даних, коли їх одночасно змінюють двоє?'],
      ['technical', 'На що ви подивитеся спершу в коді, якого ніколи не бачили?'],
    ],
  },
};

export function isRound(v: unknown): v is Round {
  return v === 'warmup' || INTERVIEWS.some((round) => round === v);
}

export function roundMinutes(v: unknown): RoundMinutes {
  return ROUND_MINUTES.find((minutes) => String(minutes) === v) ?? DEFAULT_MINUTES;
}

/** The round to offer: the one the job's stage calls for, else the one practised least. */
export function suggestRound(stage: string | null, held: readonly Round[]): Interview {
  if (stage === 'screen') return 'recruiter';
  if (stage === 'tech') return 'technical';
  const times = (round: Interview) => held.filter((r) => r === round).length;
  return [...INTERVIEWS].sort((a, b) => times(a) - times(b))[0]!;
}

/** A question with nothing prepared for it. */
export function bareQuestion({ kind, question }: { kind: string; question: string }): PrepQuestion {
  return { kind: QUESTION_KINDS.find((k) => k === kind) ?? 'about_you', question, why: '', answer: [], based_on: [], missing: null, unbacked: [], posted: [] };
}

/** The list's own questions of one kind. */
export function commonQuestions(kind: QuestionKind, language: Spoken): PrepQuestion[] {
  return Object.values(STOCK[language]).flatMap((list) => list.filter(([k]) => k === kind).map(([k, question]) => bareQuestion({ kind: k, question })));
}

/** The questions of one round, as they will be asked. `practised` holds the keys of questions already answered for this job. */
export function planRound(round: Interview, minutes: RoundMinutes, prepared: readonly PrepQuestion[], practised: ReadonlySet<string>, language: Spoken): PrepQuestion[] {
  const own = prepared.filter((q) => KINDS[round].includes(q.kind));
  const pool = [...own, ...STOCK[language][round].map(([k, question]) => bareQuestion({ kind: k, question }))];
  const isNew = (q: PrepQuestion) => !practised.has(questionKeyOf(q.question));
  const ranked = [
    ...own.filter(isNew),
    ...pool.slice(own.length).filter(isNew),
    ...pool.filter((q) => !isNew(q)),
  ];
  const seen = new Set<string>();
  const once = ranked.filter((q) => {
    const key = questionKeyOf(q.question);
    return !seen.has(key) && seen.add(key);
  });
  return once.slice(0, Math.ceil(minutes / MINUTES_A_QUESTION));
}
