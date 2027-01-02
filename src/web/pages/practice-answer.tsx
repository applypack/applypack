/** @jsxImportSource hono/jsx */
import type { FC } from 'hono/jsx';
import type { MessageKey } from '../../i18n/catalog';
import { formatList } from '../../i18n/format';
import { t } from '../../i18n/t';
import type { AnswerMarks } from '../../practice/anchor';
import { MAX_ANSWER_CHARS, MIN_ANSWER_WORDS } from '../../practice/prompts';
import type { Level, PartKey } from '../../practice/rubric';
import { changedParts, partsShown, type Attempt, type AttemptGroups } from '../../practice/view';
import type { Tone } from '../format';
import type { CheckState } from '../practice-checks';
import { Badge, Button, ConfirmAction, Disclosure, Hint, Notice, Textarea, When } from '../ui';

/*
 * A practice answer under a prepared interview question (ADR 0070): the
 * person's own words, what a check made of them, and the next try. What a
 * model wrote is marked with the language it was written in; an answer is
 * the person's own text.
 */

export interface PracticeProps extends AttemptGroups {
  jobId: number;
  /** The answers no check has marked: one at work, one that failed, or null for one nobody is checking. */
  checks: Map<number, CheckState | null>;
  /** A check of this job's answers is at work: the tab asks for its state. */
  busy: boolean;
  /** The question whose answer the person just sent or deleted: it stands open. */
  open: string | null;
  costHint: string;
  /** Where an answer's words go when it is checked; empty while no engine is available. */
  privacy: string;
}

/** Where a question sits on the tab; every form of it leads back there. */
export function questionAnchor(key: string): string {
  return `q-${key}`;
}

/** Marks the line public/pack-tab.mjs rewrites while a check runs. */
export const PRACTICE_LINE = 'data-practice-line';

const PART_LABEL = {
  episode: 'practice.part.episode',
  own_part: 'practice.part.ownPart',
  result: 'practice.part.result',
  answers_question: 'practice.part.answersQuestion',
  correct: 'practice.part.correct',
  mechanism: 'practice.part.mechanism',
  tradeoffs: 'practice.part.tradeoffs',
  own_work: 'practice.part.ownWork',
  fact_behind: 'practice.part.factBehind',
  role_fit: 'practice.part.roleFit',
  brief_clear: 'practice.part.briefClear',
} as const satisfies Record<PartKey, MessageKey>;

const LEVEL_LABEL = ['practice.level.missing', 'practice.level.partial', 'practice.level.solid', 'practice.level.strong'] as const satisfies readonly MessageKey[];
const LEVEL_TONE: readonly Tone[] = ['danger', 'warn', 'ok', 'ok'];

const VERDICT = {
  right: { label: 'practice.claim.right', tone: 'ok' },
  wrong: { label: 'practice.claim.wrong', tone: 'danger' },
  check: { label: 'practice.claim.check', tone: 'warn' },
} as const satisfies Record<AnswerMarks['claims'][number]['verdict'], { label: MessageKey; tone: Tone }>;

const SUBHEAD = 'text-note font-medium text-ink';

function levelName(level: Level | null): string {
  return t(level === null ? 'practice.level.notShown' : LEVEL_LABEL[level]);
}

/** What the folded line says of a question's answers. */
function summaryOf(attempts: readonly Attempt[], state: CheckState | null | undefined): string {
  const latest = attempts[0];
  if (!latest) return t('practice.answerThis');
  if (latest.marks) return t('practice.summary.checked', { ...partsShown(latest.marks), n: attempts.length });
  return t(state === 'checking' ? 'practice.summary.checking' : 'practice.summary.unchecked');
}

/** Under one prepared question: its answers, newest first, and the way to the next one. */
export const PracticeBlock: FC<{ practice: PracticeProps; questionKey: string; lang: string | undefined }> = ({ practice, questionKey, lang }) => {
  const attempts = practice.byQuestion.get(questionKey) ?? [];
  const [latest, ...older] = attempts;
  const state = latest && !latest.marks ? practice.checks.get(latest.id) : undefined;
  const previous = older.find((a) => a.marks);
  const open = practice.open === questionKey || state === 'checking' || state === 'failed';
  return (
    <Disclosure summary={summaryOf(attempts, state)} variant={latest ? 'quiet' : 'button'} open={open} class="mt-3">
      <div class="mt-3 space-y-3 border-l-2 border-line pl-4">
        {latest && <AttemptView attempt={latest} state={state} practice={practice} />}
        {latest?.marks && previous?.marks && <Since before={previous.marks} after={latest.marks} />}
        {state !== 'checking' &&
          (latest?.marks ? (
            <Disclosure summary={t('practice.tryAgain')} variant="button">
              <AnswerForm practice={practice} questionKey={questionKey} lang={lang} value={latest.answer} />
            </Disclosure>
          ) : (
            <AnswerForm practice={practice} questionKey={questionKey} lang={lang} value={latest?.answer ?? ''} />
          ))}
        {older.length > 0 && (
          <Disclosure summary={t('practice.earlierAttempts', { n: older.length })}>
            <div class="mt-2 space-y-4">
              {older.map((attempt) => (
                <AttemptView attempt={attempt} state={undefined} practice={practice} />
              ))}
            </div>
          </Disclosure>
        )}
      </div>
    </Disclosure>
  );
};

/** Answers to questions the current preparation no longer asks: still the person's, so still shown and deletable. */
export const EarlierQuestions: FC<{ practice: PracticeProps }> = ({ practice }) =>
  practice.earlier.length === 0 ? null : (
    <Disclosure summary={t('practice.earlierQuestions', { n: practice.earlier.length })} class="mt-5 border-t border-line pt-4">
      <Hint class="mt-1">{t('practice.earlierQuestionsHint')}</Hint>
      <div class="mt-3 space-y-5">
        {practice.earlier.map((attempt) => (
          <div>
            <div lang={attempt.language} translate="no" class="text-entity text-ink">
              {attempt.question}
            </div>
            <div class="mt-2 border-l-2 border-line pl-4">
              <AttemptView attempt={attempt} state={undefined} practice={practice} />
            </div>
          </div>
        ))}
      </div>
    </Disclosure>
  );

const AnswerForm: FC<{ practice: PracticeProps; questionKey: string; lang: string | undefined; value: string }> = ({ practice, questionKey, lang, value }) => (
  <form method="post" action={`/jobs/${practice.jobId}/interview/answers`} class="mt-2 space-y-2">
    <input type="hidden" name="question" value={questionKey} />
    <label class="block">
      <span class="block text-label text-ink">{t('practice.answerLabel')}</span>
      <Textarea name="answer" rows={6} required maxlength={MAX_ANSWER_CHARS} lang={lang} class="mt-1.5">
        {value}
      </Textarea>
    </label>
    <Button variant="violet">{t('practice.check')}</Button>
    <Hint>{t('practice.formHint', { n: MIN_ANSWER_WORDS })}</Hint>
    {(practice.costHint || practice.privacy) && <Hint>{[practice.costHint, practice.privacy].filter(Boolean).join(' ')}</Hint>}
  </form>
);

const AttemptView: FC<{ attempt: Attempt; state: CheckState | null | undefined; practice: PracticeProps }> = ({ attempt, state, practice }) => (
  <div>
    <div class="flex flex-wrap items-baseline gap-x-2 text-meta text-ink-faint">
      <span>{t('practice.yourAnswer')}</span>
      <When at={attempt.createdAt} />
    </div>
    <blockquote translate="no" class="mt-1 whitespace-pre-wrap text-sm text-ink">
      {attempt.answer}
    </blockquote>
    {attempt.marks ? (
      <Marks marks={attempt.marks} lang={attempt.language} />
    ) : state === 'checking' ? (
      <p role="status" class="mt-2 text-note text-ink-muted" {...{ [PRACTICE_LINE]: '' }}>
        {t('practice.checking')}
      </p>
    ) : (
      <Notice tone={state === 'failed' ? 'danger' : 'warn'} class="mt-2">
        {t(state === 'failed' ? 'practice.failed' : 'practice.unchecked')}
      </Notice>
    )}
    {state !== 'checking' && (
      <ConfirmAction
        action={`/jobs/${practice.jobId}/interview/answers/${attempt.id}/delete`}
        label={t('practice.delete')}
        confirm={t('practice.deleteConfirm')}
        variant="ghost"
        hidden={{ question: attempt.questionKey }}
        class="mt-2"
      />
    )}
  </div>
);

/** What a check made of an answer. A model wrote the notes and the remarks; the quotes are the answer's own words. */
const Marks: FC<{ marks: AnswerMarks; lang: string }> = ({ marks, lang }) => (
  <div class="mt-3 space-y-3">
    <ul class="space-y-2">
      {marks.parts.map((part) => (
        <li class="text-note text-ink-muted">
          <span class={SUBHEAD}>{t(PART_LABEL[part.part])}</span>{' '}
          <Badge tone={part.level === null ? 'neutral' : LEVEL_TONE[part.level]}>{levelName(part.level)}</Badge>{' '}
          {part.level === null ? (
            t('practice.notShownWhy')
          ) : (
            <span lang={lang} translate="no">
              {part.note}
            </span>
          )}
          {part.quote && (
            <q translate="no" class="mt-0.5 block text-ink-faint">
              {part.quote}
            </q>
          )}
        </li>
      ))}
    </ul>
    {marks.change && (
      <div class="rounded-md border border-line bg-surface-overlay/50 px-3.5 py-2.5 text-sm text-ink">
        <div class={SUBHEAD}>{t('practice.change')}</div>
        <div lang={lang} translate="no" class="mt-0.5">
          {marks.change}
        </div>
      </div>
    )}
    {marks.worked && (
      <div class="text-note text-ink-muted">
        <span class={SUBHEAD}>{t('practice.worked')}</span>{' '}
        <span lang={lang} translate="no">
          {marks.worked}
        </span>
      </div>
    )}
    {marks.leftOut.length > 0 && (
      <div class="text-note text-ink-muted">
        <div class={SUBHEAD}>{t('practice.leftOut')}</div>
        <ul lang={lang} translate="no" class="mt-1 list-disc space-y-0.5 pl-5">
          {marks.leftOut.map((point) => (
            <li>{point}</li>
          ))}
        </ul>
      </div>
    )}
    {marks.claims.length > 0 && (
      <div class="text-note text-ink-muted">
        <div class={SUBHEAD}>{t('practice.claims')}</div>
        <ul class="mt-1 space-y-1">
          {marks.claims.map((claim) => (
            <li>
              <Badge tone={VERDICT[claim.verdict].tone}>{t(VERDICT[claim.verdict].label)}</Badge> <q translate="no">{claim.said}</q>{' '}
              <span lang={lang} translate="no">
                {claim.why}
              </span>
            </li>
          ))}
        </ul>
      </div>
    )}
    {marks.unbacked.length > 0 && (
      <Notice tone="warn">
        {t('practice.unbacked')} <span translate="no">{formatList(marks.unbacked)}</span>
      </Notice>
    )}
  </div>
);

/** What moved since the try before, read off the two checks' levels. */
const Since: FC<{ before: AnswerMarks; after: AnswerMarks }> = ({ before, after }) => {
  const changes = changedParts(before, after);
  return (
    <div class="text-note text-ink-muted">
      {changes.length === 0 ? (
        t('practice.sinceSame')
      ) : (
        <>
          <span class={SUBHEAD}>{t('practice.since')}</span>{' '}
          {formatList(changes.map((c) => t('practice.sinceItem', { part: t(PART_LABEL[c.part]), from: levelName(c.from), to: levelName(c.to) })))}
        </>
      )}
    </div>
  );
};
