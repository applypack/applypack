import { askForJson } from '../ai-json';
import { getAiRuntime } from '../ai-runtime';
import type { InterviewLanguage } from '../interview/languages';
import { FROM_RESUME, type PrepQuestion } from '../interview/prompts';
import { listCareerNotes } from '../interview/store';
import { logger } from '../logger';
import { listFacts, listResumes } from '../resume/store';
import { settleReview } from './anchor';
import { buildPracticePrompt, parsePracticeResponse, PRACTICE_MAX_TOKENS, PRACTICE_PROMPT_VERSION, PRACTICE_TIMEOUT_MS } from './prompts';
import { latestObjection, savePracticeMarks, type StoredAnswer } from './store';
import { partsShown } from './view';

/**
 * One call: the marks of one practice answer (ADR 0070), held to the answer's
 * own words and stored on its row. Stored inputs only, no web search. False
 * when no engine answered — the answer itself is already kept.
 */
export async function checkPracticeAnswer(
  attempt: StoredAnswer,
  question: PrepQuestion,
  language: InterviewLanguage,
  jobDescription: string,
): Promise<boolean> {
  const started = Date.now();
  const [notes, facts, resumes, earlier] = await Promise.all([listCareerNotes(), listFacts(), listResumes(), attempt.objection ? null : latestObjection(attempt.jobId, attempt.questionKey)]);
  const said = attempt.objection ?? earlier;
  const cited = new Set(question.based_on.filter((name) => name !== FROM_RESUME));
  const ai = await getAiRuntime();
  const answer = await askForJson(
    ai,
    {
      ...buildPracticePrompt({
        question: { kind: question.kind, question: question.question, why: question.why, points: question.answer },
        notes: notes.filter((n) => cited.has(n.title.trim())),
        answer: attempt.answer,
        turns: attempt.turns,
        spoken: attempt.heard !== null,
        // Words mended since carry no marks: the check that was wrong read other ones.
        objection: said ? { text: said, ofThis: attempt.objection !== null && attempt.marks !== null } : null,
        language,
      }),
      maxTokens: PRACTICE_MAX_TOKENS,
      label: 'practice-review',
      role: 'resume',
      timeoutMs: PRACTICE_TIMEOUT_MS,
      subject: { jobId: attempt.jobId },
    },
    parsePracticeResponse,
    { jobId: attempt.jobId, practiceAnswerId: attempt.id },
  );
  if (!answer) return false;
  const marks = settleReview(answer.data, {
    kind: question.kind,
    answer: attempt.answer,
    points: question.answer,
    // Whatever the person or the posting states is no invention of the answer's.
    sources: [
      question.question,
      ...question.answer,
      jobDescription,
      ...notes.map((n) => `${n.title}\n${n.text}`),
      ...resumes.map((r) => r.text),
      ...facts.filter((f) => f.status === 'confirmed').map((f) => `${f.term} ${f.note ?? ''}`),
    ],
  });
  // Marks for words that are no longer the attempt's are nobody's: the answer was changed or deleted meanwhile.
  if (!(await savePracticeMarks(attempt, marks, answer.model, PRACTICE_PROMPT_VERSION))) return true;
  logger.info(
    {
      jobId: attempt.jobId,
      practiceAnswerId: attempt.id,
      kind: question.kind,
      ...partsShown(marks),
      levelsUnquoted: marks.parts.filter((p) => p.level === null).length,
      unbackedFigures: marks.unbacked.length,
      promptVersion: PRACTICE_PROMPT_VERSION,
      ms: Date.now() - started,
    },
    'practice: checked',
  );
  return true;
}
