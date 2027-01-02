import { followupLine } from '../practice/followups';
import { LEVELS, partName } from '../practice/rubric';
import type { Round } from '../practice/rounds';
import { cameLater } from '../practice/session';
import { spokenLanguage } from '../practice/spoken';
import type { Attempt } from '../practice/view';
import { dayIn } from '../zoned-day';
import { mdText } from './applications-export';

/*
 * Everything practised, as one file to keep (ADR 0074). Pure. Markdown in
 * English, as the other exports are: made to be read, not loaded back.
 */

const ROUND_NAME: Record<Round, string> = { recruiter: 'Recruiter screen', behavioral: 'Your past work', technical: 'Technical conversation', warmup: 'Warm-up' };

type ExportAnswer = Pick<Attempt, 'question' | 'answer' | 'language' | 'turns' | 'marks' | 'objection' | 'createdAt'>;

export interface ExportRound {
  round: Round;
  job: string;
  createdAt: Date;
  answers: readonly ExportAnswer[];
}

const quoted = (text: string): string[] => text.split('\n').map((line) => `> ${mdText(line)}`.trimEnd());

function answerLines({ question, answer, language, turns, marks, objection }: ExportAnswer): string[] {
  const said = (turns ?? [{ asked: null, text: answer }]).flatMap((turn) => [...(turn.asked ? [`*${followupLine(turn.asked, spokenLanguage(language) ?? 'en')}*`, ''] : []), ...quoted(turn.text), '']);
  return [
    `### ${mdText(question)}`,
    '',
    ...said,
    ...(marks
      ? [
          ...marks.parts.flatMap((part) => (part.level === null ? [] : [`- ${partName(part.part)}: ${LEVELS[part.level]}${cameLater(part.quote, turns) ? ', only after a follow-up' : ''}. ${mdText(part.note)}`, ...(part.quote ? [`  > ${mdText(part.quote)}`] : [])])),
          `- To change: ${mdText(marks.change)}`,
          ...(marks.worked ? [`- Worked: ${mdText(marks.worked)}`] : []),
          ...marks.claims.map((claim) => `- You stated "${mdText(claim.said)}": ${claim.verdict}. ${mdText(claim.why)}`),
          ...marks.leftOut.map((point) => `- Left out of the prepared points: ${mdText(point)}`),
          ...(marks.unbacked.length > 0 ? [`- Not in the history or resume: ${marks.unbacked.map(mdText).join(', ')}`] : []),
          '',
        ]
      : []),
    ...(objection ? [`You said of a check of it: ${mdText(objection)}`, ''] : []),
  ];
}

/** `single` holds the answers written under a job's prepared questions, each with its job. */
export function practiceMarkdown(rounds: readonly ExportRound[], single: readonly (ExportAnswer & { job: string })[], timeZone: string, now: Date): string {
  const lines = [`# Interview practice — ${dayIn(now, timeZone)}`, ''];
  for (const round of rounds.filter((r) => r.answers.length > 0)) {
    lines.push(`## ${ROUND_NAME[round.round]} — ${mdText(round.job)}, ${dayIn(round.createdAt, timeZone)}`, '', ...round.answers.flatMap(answerLines));
  }
  for (const answer of single) {
    lines.push(`## One question — ${mdText(answer.job)}, ${dayIn(answer.createdAt, timeZone)}`, '', ...answerLines(answer));
  }
  return `${lines.join('\n').trimEnd()}\n`;
}
