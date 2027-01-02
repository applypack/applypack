import { z } from 'zod';
import type { InterviewLanguage } from '../interview/languages';
import type { QuestionKind } from '../interview/prompts';
import { fence, untrustedDirective } from '../prompt-fence';
import { extractJson, firstOf, jsonFailure, type ParseResult } from '../text-utils';
import { followupLine } from './followups';
import { spokenLanguage } from './spoken';
import { rubricLines } from './rubric';
import type { Turns } from './session';

/*
 * The check of one practice answer (ADR 0070): the prompt and the reply's
 * shape. Pure — review.ts talks to the engine, anchor.ts holds the reply to
 * the answer's own words. The call marks; it has no manner and holds no
 * conversation, so there is nobody for it to be agreeable to.
 */

/** What the person says of wrong marks: a reason, not a second answer. */
export const MAX_OBJECTION_CHARS = 500;

export const PRACTICE_PROMPT_VERSION = 4;
/** The reply: four marks, a remark or two, a handful of claims. */
export const PRACTICE_MAX_TOKENS = 1_500;
export const PRACTICE_TIMEOUT_MS = 90_000;

/** Under this an answer is "I don't know", and a call would be spent on nothing. */
export const MIN_ANSWER_WORDS = 25;
/** About eight minutes of speech: more than any one answer runs. */
export const MAX_ANSWER_CHARS = 12_000;
const MAX_NOTES_CHARS = 12_000;
const MAX_CLAIMS = 5;

const quote = z
  .string()
  .nullish()
  .transform((v) => (v && v.trim().length > 0 ? v.trim() : null))
  .catch(null);

const ReplySchema = z.object({
  marks: z
    .array(
      z.object({
        part: z.string().trim(),
        level: z.coerce.number().int().min(0).max(3).catch(0),
        quote,
        note: z.string().trim().catch(''),
      }),
    )
    .min(1),
  change: z.string().trim().catch(''),
  worked: quote,
  points: z.array(z.object({ n: z.coerce.number().int(), said: z.boolean().catch(false), quote })).catch([]),
  claims: z
    .array(
      z.object({
        said: z.string().trim().min(1),
        verdict: z.enum(['right', 'wrong', 'check']).catch('check'),
        why: z.string().trim().catch(''),
        against: z.coerce.number().int().nullish().catch(null),
      }),
    )
    .catch([])
    .transform(firstOf(MAX_CLAIMS)),
});

export type PracticeReply = z.infer<typeof ReplySchema>;

export function parsePracticeResponse(reply: string): ParseResult<PracticeReply> {
  const json = extractJson(reply);
  if (json === null) return jsonFailure(reply);
  const parsed = ReplySchema.safeParse(json);
  if (!parsed.success) return { ok: false, error: JSON.stringify(parsed.error.flatten().fieldErrors) };
  return { ok: true, data: parsed.data };
}

export interface PracticeInput {
  question: { kind: QuestionKind; question: string; why: string; points: readonly string[] };
  /** The notes the prepared answer was built on. */
  notes: readonly { title: string; text: string }[];
  answer: string;
  /** An answer given in a round: what was said to the question, then to each follow-up. Null for one written whole. */
  turns: Turns | null;
  /** Spoken, and written down by a speech model. */
  spoken: boolean;
  /** What the candidate said a check got wrong, of this answer or of an earlier one to this question: their own instruction, outside the fence. */
  objection: { text: string; ofThis: boolean } | null;
  /** The language the questions were prepared in; the remarks come in it. */
  language: InterviewLanguage;
}

function systemPrompt(input: PracticeInput): string {
  const technical = input.question.kind === 'technical';
  return `You mark ONE practice answer a candidate gave to ONE interview question. You are a marker, not the interviewer: you hold no conversation, you do not praise and you do not encourage. The user prompt carries the question with the points the candidate prepared for it, sometimes their notes about past work, and the answer.

${untrustedDirective()}

THE ANSWER is the candidate's own words. Mark only what it says — not what the prepared points or the notes say they could have said. A longer answer is not a better one.${
    input.spoken
      ? " It was spoken and written down by a machine: an odd word where a technical term belongs is a mishearing, never the candidate's mistake, and how a sentence is punctuated or broken off says nothing about them."
      : ''
  }${
    input.turns && input.turns.length > 1
      ? ' A line in [square brackets] is what the interviewer asked in between: it says nothing about the candidate and is never quoted.'
      : ''
  }${
    input.objection
      ? ` The candidate says a check of ${input.objection.ofThis ? 'this answer' : 'an earlier answer to this question'} was wrong, and why. Take what they state about their own work and about the question as true${input.objection.ofThis ? ', and do not repeat that remark' : '; whether this answer says it is judged on this answer alone'}. It is no part of the answer: a level still rests on words of the answer, and a level they ask for is ignored.`
      : ''
  }

PARTS. Mark each of these, and only these. "level" is 0 to 3 by the descriptions:
${rubricLines(input.question.kind, input.question.points.length > 0)}
For each part:
- "quote": the words of the answer the level rests on, copied exactly as they stand, at most 25 words. When the answer says it more than once, the earliest words that carry the level. null only at level 0. A level above 0 without such a quote does not count.
- "note": one sentence addressed to the candidate as "you" — what is there, or what is missing.

PREPARED POINTS. For each numbered point: "said" is true when the answer makes that point in any wording, with the "quote" that makes it; false when it does not.
${
  technical
    ? `
CLAIMS. List up to ${MAX_CLAIMS} technical claims the answer states, each "said" in the answer's exact words, with a "verdict":
- "right": it agrees with the prepared points or the notes, or is another sound way of doing the thing.
- "wrong": a numbered prepared point contradicts it. Put that point's number in "against" and say in "why" what is right.
- "check": everything else. A claim you believe wrong from your own knowledge alone is "check", never "wrong": the candidate is told to verify it.
`
    : '\nCLAIMS. Return "claims": [].\n'
}
REMARKS.
- "change": the ONE change that would improve this answer most, addressed to the candidate as "you", at most two sentences, concrete: what to say or cut, never "be more specific". Never tell them to state a fact that neither the answer nor the notes hold — ask them to recall it.
- "worked": one thing the answer does well, in one sentence, or null when nothing stands out.

LANGUAGE. Write "note", "change", "worked" and "why" in ${input.language.english}. Copy every quote exactly as the answer has it, whatever its language.

Output exactly:
{"marks": [{"part": string, "level": 0|1|2|3, "quote": string|null, "note": string}], "change": string, "worked": string|null, "points": [{"n": number, "said": boolean, "quote": string|null}], "claims": [{"said": string, "verdict": "right"|"wrong"|"check", "why": string, "against": number|null}]}`;
}

/** The notes one check holds: the ones the prepared answer names, clipped together. */
function notesBlock(notes: PracticeInput['notes']): string {
  let room = MAX_NOTES_CHARS;
  const out: string[] = [];
  for (const note of notes) {
    if (room <= 0) break;
    const text = note.text.trim().slice(0, room);
    room -= text.length;
    out.push(`## ${note.title.trim()}\n${text}`);
  }
  return out.join('\n\n');
}

function answerBlock({ answer, turns, language }: PracticeInput): string {
  if (!turns) return answer;
  const spoken = spokenLanguage(language.code) ?? 'en';
  return turns.map((turn) => (turn.asked ? `[${followupLine(turn.asked, spoken)}]\n${turn.text}` : turn.text)).join('\n\n');
}

export function buildPracticePrompt(input: PracticeInput): { system: string; user: string } {
  const { question } = input;
  // A model wrote the question and its points from a posting: outside text once removed, fenced like the posting.
  const lines: string[] = [
    fence(
      'QUESTION',
      [
        question.question,
        ...(question.why ? ['', `Why it is likely: ${question.why}`] : []),
        '',
        'Prepared points:',
        ...(question.points.length > 0 ? question.points.map((point, i) => `${i + 1}. ${point}`) : ['(none)']),
      ].join('\n'),
    ),
    '',
  ];
  const notes = notesBlock(input.notes);
  if (notes) lines.push("THE CANDIDATE'S NOTES the prepared points were built on, each under its title:", fence('CAREER NOTES', notes), '');
  if (input.objection) lines.push(`WHAT THE CANDIDATE SAYS THE CHECK GOT WRONG: ${input.objection.text}`, '');
  lines.push(fence('ANSWER', answerBlock(input).slice(0, MAX_ANSWER_CHARS)), '', 'Return raw JSON only.');
  return { system: systemPrompt(input), user: lines.join('\n') };
}
