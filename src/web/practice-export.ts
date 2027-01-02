import { followupLine } from '../practice/followups';
import { LEVELS, partName } from '../practice/rubric';
import type { Round } from '../practice/rounds';
import type { Attempt } from '../practice/view';
import { dayIn } from '../zoned-day';
import { mdText } from './applications-export';

/*
 * Everything practised, as one file to keep (ADR 0074). Pure. Markdown in
 * English, as the other exports are: made to be read, not loaded back.
 */

const ROUND_NAME: Record<Round, string> = { recruiter: 'Recruiter screen', behavioral: 'Your past work', technical: 'Technical conversation' };

type ExportAnswer = Pick<Attempt, 'question' | 'answer' | 'turns' | 'marks' | 'createdAt'>;

export interface ExportRound {
  round: Round;
  job: string;
  createdAt: Date;
  answers: readonly ExportAnswer[];
}

const quoted = (text: string): string[] => text.split('\n').map((line) => `> ${mdText(line)}`.trimEnd());

function answerLines({ question, answer, turns, marks }: ExportAnswer): string[] {
  const said = (turns ?? [{ asked: null, text: answer }]).flatMap((turn) => [...(turn.asked ? [`*${followupLine(turn.asked)}*`, ''] : []), ...quoted(turn.text), '']);
  return [
    `### ${mdText(question)}`,
    '',
    ...said,
    ...(marks
      ? [
          ...marks.parts.flatMap((part) => (part.level === null ? [] : [`- ${partName(part.part)}: ${LEVELS[part.level]}. ${mdText(part.note)}`])),
          `- To change: ${mdText(marks.change)}`,
          ...(marks.worked ? [`- Worked: ${mdText(marks.worked)}`] : []),
          '',
        ]
      : []),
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
