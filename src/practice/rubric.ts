import type { QuestionKind } from '../interview/prompts';

/*
 * What a practice answer is marked on (ADR 0070). Pure. Four parts a kind of
 * question, each with four levels described in words: a scale with a
 * sentence per level is marked more alike by two readers than a bare one.
 * The rows are the prompt's own text and are not translated; a page names a
 * part and a level through the catalog.
 */

export const LEVELS = ['missing', 'partial', 'solid', 'strong'] as const;
export type Level = 0 | 1 | 2 | 3;

export const PART_KEYS = [
  'episode',
  'own_part',
  'result',
  'answers_question',
  'correct',
  'mechanism',
  'tradeoffs',
  'own_work',
  'fact_behind',
  'role_fit',
  'brief_clear',
] as const;
export type PartKey = (typeof PART_KEYS)[number];

interface Part {
  /** What the prompt calls it. */
  name: string;
  /** One sentence per level, Missing first. */
  levels: readonly [string, string, string, string];
}

const PARTS: Record<PartKey, Part> = {
  episode: {
    name: 'One real episode',
    levels: [
      'Generalities only ("I always…", "I would…").',
      'An episode with no time, place or stakes, or two blurred together.',
      'One identifiable past situation with enough context to follow.',
      'One episode, its stakes and constraints clear in a few sentences.',
    ],
  },
  own_part: {
    name: 'Own part',
    levels: [
      'Only "we", or what others did.',
      'Some actions of their own, with no decisions or reasons.',
      'What the speaker did and why, in order.',
      'Their own decisions, the alternatives weighed, how others were brought along.',
    ],
  },
  result: {
    name: 'The result',
    levels: [
      'No outcome is stated.',
      'A vague outcome ("it went well").',
      'What changed, and for whom.',
      "A measure or a checkable fact, with the speaker's share of it stated honestly.",
    ],
  },
  answers_question: {
    name: 'Answers the question',
    levels: [
      'Talks about something else.',
      'Touches what was asked; most of the answer is elsewhere.',
      'Clearly answers what was asked.',
      'Answers it directly and ties the ending back to the question.',
    ],
  },
  correct: {
    name: 'Correct',
    levels: [
      'The central claim contradicts the prepared points or the notes, or the key points are absent.',
      'The core agrees with them, with a material error or a major point missing.',
      'The key points, with no material error.',
      'Also corrects a common misconception or states a precise boundary.',
    ],
  },
  mechanism: {
    name: 'How it works',
    levels: [
      'Names the thing only.',
      'Defines it, and does not say how or why it works.',
      'Explains how it works one level below the definition.',
      'Goes a level deeper and stays consistent; says where the explanation stops.',
    ],
  },
  tradeoffs: {
    name: 'Trade-offs',
    levels: [
      'None.',
      'One-sided ("it is faster").',
      'When to use it, when not, one alternative and its cost.',
      'Weighs alternatives against stated constraints and names how it fails.',
    ],
  },
  own_work: {
    name: 'From their own work',
    levels: [
      'No example.',
      "A generic example, or someone else's.",
      "A specific use in the speaker's own work, with their role.",
      'The example holds a decision, its reason and what happened.',
    ],
  },
  fact_behind: {
    name: 'A fact behind it',
    levels: [
      'Claims about themselves with nothing to check.',
      'A vague reference to past work.',
      "One concrete fact from the speaker's own work backs the answer.",
      'A measure or a checkable fact, stated honestly.',
    ],
  },
  role_fit: {
    name: 'Fit to this role',
    levels: [
      'No link to this role or this company.',
      'A generic link that would fit any employer.',
      'Ties the answer to something this question or this employer asks for.',
      'Says in a sentence why it matters for this role, unforced.',
    ],
  },
  brief_clear: {
    name: 'Brief and clear',
    levels: [
      'Hard to follow, or wanders.',
      'Followable, but repeats itself or trails off.',
      'A clear line from start to end, nothing essential missing.',
      'Could be retold after one hearing; nothing to cut.',
    ],
  },
};

export const partName = (key: PartKey): string => PARTS[key].name;

const PARTS_OF: Record<QuestionKind, readonly PartKey[]> = {
  behavioral: ['episode', 'own_part', 'result', 'answers_question'],
  technical: ['correct', 'mechanism', 'tradeoffs', 'own_work'],
  about_you: ['answers_question', 'fact_behind', 'role_fit', 'brief_clear'],
  company: ['answers_question', 'fact_behind', 'role_fit', 'brief_clear'],
};

/**
 * The parts an answer to this kind of question is marked on, in the order a
 * page shows them. Nothing is called correct or wrong on a question with no
 * prepared points (`prepared` false): there is nothing to hold it against but
 * the model's own memory.
 */
export function partsFor(kind: QuestionKind, prepared = true): readonly PartKey[] {
  return prepared ? PARTS_OF[kind] : PARTS_OF[kind].filter((part) => part !== 'correct');
}

/** The rubric as the prompt carries it: each part's key, its name and its four levels. */
export function rubricLines(kind: QuestionKind, prepared = true): string {
  return partsFor(kind, prepared)
    .map((key) => {
      const part = PARTS[key];
      return [`"${key}" — ${part.name}`, ...part.levels.map((line, level) => `  ${level} (${LEVELS[level]}): ${line}`)].join('\n');
    })
    .join('\n');
}
