/** @jsxImportSource hono/jsx */
import type { FC } from 'hono/jsx';
import type { MessageKey } from '../../i18n/catalog';
import { formatList, formatNumber } from '../../i18n/format';
import { t } from '../../i18n/t';
import type { AnswerMarks } from '../../practice/anchor';
import { deliveryOf } from '../../practice/delivery';
import { MAX_NOTE_TITLE_CHARS } from '../../interview/prompts';
import { MAX_ANSWER_CHARS, MAX_OBJECTION_CHARS, MIN_ANSWER_WORDS } from '../../practice/prompts';
import type { Level, PartKey } from '../../practice/rubric';
import { cameLater, type Turns } from '../../practice/session';
import { PACK_MB } from '../../practice/speech-pack';
import type { Spoken } from '../../practice/spoken';
import type { SpeechState } from '../../practice/speech-store';
import { changedParts, partsShown, type Attempt, type AttemptGroups } from '../../practice/view';
import { countWords } from '../../resume/prompts';
import type { Tone } from '../format';
import { jobHref } from '../job-tabs';
import type { CheckState } from '../practice-checks';
import { Badge, Button, ConfirmAction, Disclosure, Hint, Input, Notice, Textarea, When } from '../ui';

/*
 * A practice answer under a prepared interview question (ADR 0070): the
 * person's own words, what a check made of them, and the next try. What a
 * model wrote is marked with the language it was written in; an answer is
 * the person's own text.
 */

export interface PracticeProps extends AttemptGroups {
  jobId: number;
  /** What the checks of the answers are at: one at work, one that failed, or null for one nobody is checking. */
  checks: Map<number, CheckState | null>;
  /** A check of this job's answers is at work: the tab asks for its state. */
  busy: boolean;
  /** The question whose answer the person just sent or deleted: it stands open. */
  open: string | null;
  costHint: string;
  /** Where an answer's words go when it is checked; empty while no engine is available. */
  privacy: string;
  /** Answering out loud; null where the interview is in a language the speech model was not measured in. */
  speaking: { state: SpeechState; language: Spoken; /** The words to expect under each question, by its key. */ terms: Map<string, string[]> } | null;
}

/** Where a question sits on the tab; every form of it leads back there. */
export function questionAnchor(key: string): string {
  return `q-${key}`;
}

/** Where an answer is read: its round's report, or under its question while there is none. */
export const answerHref = (answer: { id: number; jobId: number; sessionId: number | null; questionKey: string; open: boolean }): string =>
  answer.sessionId === null || answer.open ? jobHref(answer.jobId, 'interview', { q: answer.questionKey }, `a-${answer.id}`) : `/practice/${answer.sessionId}#a-${answer.id}`;

/** Marks the line public/pack-tab.mjs rewrites while a check runs. */
export const PRACTICE_LINE = 'data-practice-line';

export const PART_LABEL = {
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
  if (latest.marks && state !== 'checking') return t('practice.summary.checked', { ...partsShown(latest.marks), n: attempts.length });
  return t(state === 'checking' ? 'practice.summary.checking' : 'practice.summary.unchecked');
}

/** Under one prepared question: its answers, newest first, and the way to the next one. */
export const PracticeBlock: FC<{ practice: PracticeProps; questionKey: string; lang: string | undefined }> = ({ practice, questionKey, lang }) => {
  const attempts = practice.byQuestion.get(questionKey) ?? [];
  const [latest, ...older] = attempts;
  const state = latest ? practice.checks.get(latest.id) : undefined;
  const previous = older.find((a) => a.marks);
  const open = practice.open === questionKey || state === 'checking' || state === 'failed';
  return (
    <Disclosure summary={summaryOf(attempts, state)} variant={latest ? 'quiet' : 'button'} open={open} class="mt-3">
      <div class="mt-3 space-y-3 border-l-2 border-line pl-4">
        {latest && <AttemptView attempt={latest} state={state} practice={practice} latest />}
        {latest?.marks && previous?.marks && <Since before={previous.marks} after={latest.marks} />}
        {state !== 'checking' &&
          (latest?.marks ? (
            <Disclosure summary={t('practice.tryAgain')} variant="button">
              <AnswerForm practice={practice} questionKey={questionKey} lang={lang} value={latest.answer} spoken={null} />
            </Disclosure>
          ) : (
            <AnswerForm practice={practice} questionKey={questionKey} lang={lang} value={latest?.answer ?? ''} spoken={latest ?? null} />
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

const AnswerForm: FC<{
  practice: PracticeProps;
  questionKey: string;
  lang: string | undefined;
  value: string;
  /** An answer no check has read yet: mended and sent again, it is still the spoken one. */
  spoken: Pick<Attempt, 'heard' | 'speech'> | null;
}> = ({ practice, questionKey, lang, value, spoken }) => (
  <form method="post" action={`/jobs/${practice.jobId}/interview/answers`} class="mt-2 space-y-2">
    <input type="hidden" name="question" value={questionKey} />
    {practice.speaking && practice.speaking.state.status !== 'nowhere' && (
      <>
        <input type="hidden" name="heard" value={spoken?.heard ?? ''} />
        <input type="hidden" name="speech" value={spoken?.speech ? JSON.stringify(spoken.speech) : ''} />
        <div data-speak={JSON.stringify(practice.speaking.terms.get(questionKey) ?? [])} class="text-meta text-ink-faint" />
      </>
    )}
    {practice.speaking?.state.status === 'nowhere' && <Hint>{t('speech.noFolder')}</Hint>}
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

/**
 * What public/practice-answer.mjs puts into each answer form where the browser
 * can hear: one on the page, cloned per question. Every view but one is hidden.
 */
export const SpeakTemplate: FC = () => (
  <template id="speak-template">
    <div class="space-y-2">
      <div data-view="offer">
        <Button type="button" variant="secondary" data-part="speak">
          {t('speech.speak')}
        </Button>
      </div>
      <div data-view="get" hidden class="space-y-2 rounded-md border border-line bg-surface-overlay/50 px-3.5 py-3">
        <p class="text-sm text-ink">{t('speech.needsModel')}</p>
        <Hint>{t('speech.needsModelHint', { mb: PACK_MB })}</Hint>
        <div class="flex flex-wrap gap-2">
          <Button type="button" data-part="download">
            {t('speech.download', { mb: PACK_MB })}
          </Button>
          <Button type="button" variant="secondary" data-part="later">
            {t('speech.typeInstead')}
          </Button>
        </div>
      </div>
      <div data-view="downloading" hidden class="space-y-2">
        <progress data-part="bar" aria-label={t('speech.model')} class="block h-2 w-full max-w-md accent-accent-strong" />
        <div class="flex flex-wrap items-center gap-3 text-note tabular-nums text-ink-muted">
          <span data-part="progress" />
          <Button type="button" size="sm" variant="secondary" data-part="cancelDownload">
            {t('speech.cancel')}
          </Button>
        </div>
      </div>
      <div data-view="starting" hidden>
        <Button type="button" variant="ghost" data-part="cancelStart">
          {t('speech.cancel')}
        </Button>
      </div>
      <div data-view="listening" hidden class="space-y-2">
        <div class="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-ink">
          <span class="inline-flex items-center gap-2 font-medium">
            <span aria-hidden="true" class="h-2.5 w-2.5 rounded-full bg-danger" />
            {t('speech.listening')}
          </span>
          <span data-part="clock" class="tabular-nums text-ink-muted" />
          <span aria-hidden="true" class="h-1.5 w-24 overflow-hidden rounded-full bg-line">
            <span data-part="level" class="block h-full w-0 bg-ok" />
          </span>
          <Button type="button" data-part="done">
            {t('speech.done')}
          </Button>
          <Button type="button" variant="secondary" data-part="again">
            {t('speech.startOver')}
          </Button>
          <Button type="button" variant="ghost" data-part="cancel">
            {t('speech.cancel')}
          </Button>
        </div>
        <Hint>{t('speech.listeningHint')}</Hint>
      </div>
      <p data-part="line" role="status" class="text-note text-ink-muted empty:hidden" />
    </div>
  </template>
);

/** How a spoken answer was given, in plain figures: counted, not judged. */
export const DeliveryLine: FC<{ attempt: Pick<Attempt, 'heard' | 'speech'> }> = ({ attempt }) => {
  if (!attempt.heard || !attempt.speech) return null;
  const { seconds, wordsPerMinute, longestPauseSeconds } = deliveryOf(attempt.speech, countWords(attempt.heard));
  return (
    <div class="mt-1 text-meta tabular-nums text-ink-faint">
      {t('practice.delivery', { length: seconds < 60 ? 'short' : 'long', m: Math.floor(seconds / 60), s: seconds % 60, pace: wordsPerMinute, pause: formatNumber(longestPauseSeconds) })}
    </div>
  );
};

const AttemptView: FC<{ attempt: Attempt; state: CheckState | null | undefined; practice: PracticeProps; latest?: boolean }> = ({ attempt, state, practice, latest = false }) => (
  <div id={`a-${attempt.id}`} class="scroll-mt-4">
    <div class="flex flex-wrap items-baseline gap-x-2 text-meta text-ink-faint">
      <span>{t('practice.yourAnswer')}</span>
      <When at={attempt.createdAt} />
    </div>
    <blockquote translate="no" class="mt-1 whitespace-pre-wrap text-sm text-ink">
      {attempt.answer}
    </blockquote>
    <DeliveryLine attempt={attempt} />
    {state === 'checking' && (
      <p role="status" class="mt-2 text-note text-ink-muted" {...{ [PRACTICE_LINE]: '' }}>
        {t('practice.checking')}
      </p>
    )}
    {attempt.marks && <Marks marks={attempt.marks} lang={attempt.language} />}
    {attempt.marks && latest && <AfterMarks jobId={practice.jobId} attempt={attempt} state={state} />}
    {!attempt.marks && state !== 'checking' && (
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
export const Marks: FC<{ marks: AnswerMarks; lang: string; /** An answer given in a round, turn by turn. */ turns?: Turns | null }> = ({ marks, lang, turns = null }) => (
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
            <span class="mt-0.5 block text-ink-faint">
              <q translate="no">{part.quote}</q>
              {cameLater(part.quote, turns) && <span class="text-meta"> · {t('round.cameLater')}</span>}
            </span>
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

/** An episode, or a fact of the person's own work, that the answer really tells: what later answers can be built on. */
const TELLS: readonly PartKey[] = ['episode', 'own_work', 'fact_behind'];

/** What the person can do with a marked answer: keep its story, or say the marks are wrong. */
export const AfterMarks: FC<{ jobId: number; attempt: Attempt; state: CheckState | null | undefined }> = ({ jobId, attempt, state }) => {
  // A check is reading it again: what is above may change under the forms.
  if (state === 'checking') return null;
  const told = attempt.marks?.parts.some((p) => TELLS.includes(p.part) && p.level !== null && p.level >= 2);
  return (
    <div class="mt-3 space-y-2">
      {state === 'failed' && <Notice tone="danger">{t('practice.objection.failed')}</Notice>}
      {attempt.objection && (
        <p class="text-note text-ink-muted">
          {t('practice.objection.said')} <q translate="no">{attempt.objection}</q>
        </p>
      )}
      {told && (
        <Disclosure summary={t('practice.story.save')}>
          <form method="post" action="/career/notes" class="mt-2 space-y-2">
            <input type="hidden" name="jobId" value={jobId} />
            <label class="block">
              <span class="block text-label text-ink">{t('interview.history.noteTitle')}</span>
              <Input name="title" value={attempt.question.slice(0, MAX_NOTE_TITLE_CHARS)} maxlength={MAX_NOTE_TITLE_CHARS} translate="no" class="mt-1.5" />
            </label>
            <Textarea name="text" rows={6} required aria-label={t('practice.yourAnswer')}>
              {attempt.answer}
            </Textarea>
            <Button size="sm">{t('interview.history.add')}</Button>
            <Hint>{t('practice.story.hint')}</Hint>
          </form>
        </Disclosure>
      )}
      <Disclosure summary={t('practice.objection.open')}>
        <form method="post" action={`/practice/answers/${attempt.id}/objection`} class="mt-2 space-y-2">
          <label class="block">
            <span class="block text-label text-ink">{t('practice.objection.label')}</span>
            <Textarea name="objection" rows={2} required maxlength={MAX_OBJECTION_CHARS} class="mt-1.5">
              {attempt.objection ?? ''}
            </Textarea>
          </label>
          <Button size="sm">{t('practice.objection.send')}</Button>
          <Hint>{t('practice.objection.hint')}</Hint>
        </form>
      </Disclosure>
    </div>
  );
};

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
