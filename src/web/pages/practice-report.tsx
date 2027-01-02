/** @jsxImportSource hono/jsx */
import type { FC } from 'hono/jsx';
import { t } from '../../i18n/t';
import { followupLine } from '../../practice/followups';
import { MAX_ANSWER_CHARS, MIN_ANSWER_WORDS } from '../../practice/prompts';
import { reportLead } from '../../practice/report';
import { answerTo, type StoredAnswer, type StoredRound } from '../../practice/store';
import { countWords } from '../../resume/prompts';
import type { FlashMessage } from '../flash';
import { jobHref } from '../job-tabs';
import { Layout } from '../layout';
import type { CheckState } from '../practice-checks';
import { Button, Card, CardHeader, ConfirmAction, Disclosure, Flash, Hint, Notice, PageHeader, Textarea, When } from '../ui';
import { AfterMarks, DeliveryLine, Marks, PRACTICE_LINE } from './practice-answer';
import { ROUND_LABEL, roundLength, roundPlace } from './practice-rounds-card';

/*
 * A practice round after it is over (ADR 0072): what to work on, what
 * worked, and every question with what was said to it. Its marks are the
 * ones each answer got; the page adds no verdict of its own.
 */

/** A check is one call of some seconds: asked about at that pace. */
const REFRESH_MS = 4000;

export const PracticeReportPage: FC<{
  round: StoredRound;
  jobTitle: string;
  checks: Map<number, CheckState | null>;
  /** An answer stands unmarked that a check could mark. */
  canCheck: boolean;
  flash?: FlashMessage | null;
}> = ({ round, jobTitle, checks, canCheck, flash }) => {
  const topics = round.questions.map((question, topic) => ({ question, topic, answer: answerTo(round, topic) }));
  const marked = topics.filter(({ answer }) => answer?.marks);
  const lead = reportLead(topics.map(({ topic, answer }) => ({ topic, marks: answer?.marks ?? null })));
  const checking = [...checks.values()].filter((state) => state === 'checking').length;
  const title = t('round.report.title', { round: t(ROUND_LABEL[round.round]) });
  return (
    <Layout title={title} active="practice" refreshWithoutScript={checking > 0 ? REFRESH_MS / 1000 : undefined}>
      <PageHeader title={title} back={{ href: jobHref(round.jobId, 'interview'), label: jobTitle, labelIsData: true }}>
        {t('round.answered', { n: round.answers.length, of: round.questions.length })} · {roundLength(round.seconds)} · <When at={round.createdAt} />
      </PageHeader>
      <Flash flash={flash} />
      <div class="space-y-5">
        {checking > 0 && (
          <p role="status" class="text-sm text-ink-muted" {...{ [PRACTICE_LINE]: '' }}>
            {t('round.report.checking', { n: checking })}
          </p>
        )}
        {checking === 0 && canCheck && (
          <Notice tone="warn">
            <form method="post" action={`/practice/${round.id}/check`} class="flex flex-wrap items-center gap-3">
              <span>{t('round.report.unchecked')}</span>
              <Button size="sm">{t('round.report.check')}</Button>
            </form>
          </Notice>
        )}
        {/* With one answer marked it would only repeat the card below. */}
        {marked.length > 1 && (lead.changes.length > 0 || lead.worked) && (
          <Card>
            {lead.changes.length > 0 && (
              <>
                <CardHeader title={t('round.report.workOn')} />
                <ol class="space-y-2 text-sm text-ink">
                  {lead.changes.map((change) => (
                    <li>
                      <a href={`#t-${change.topic}`} class="text-accent-strong hover:underline">
                        {t('round.report.question', { n: roundPlace(change.topic) })}
                      </a>{' '}
                      <span lang={round.language} translate="no">
                        {change.text}
                      </span>
                    </li>
                  ))}
                </ol>
              </>
            )}
            {lead.worked && (
              <p class="mt-4 text-sm text-ink-muted">
                <span class="font-medium text-ink">{t('practice.worked')}</span>{' '}
                <span lang={round.language} translate="no">
                  {lead.worked.text}
                </span>
              </p>
            )}
          </Card>
        )}
        {topics.map(({ question, topic, answer }) => (
          <Card id={`t-${topic}`} class="scroll-mt-4">
            <div class="text-meta text-ink-faint">{t('round.report.question', { n: roundPlace(topic) })}</div>
            <div lang={round.language} translate="no" class="mt-1 text-entity text-ink">
              {question.question}
            </div>
            {answer ? <Answer round={round} answer={answer} state={checks.get(answer.id) ?? null} /> : <p class="mt-2 text-note text-ink-faint">{t('round.report.notAnswered')}</p>}
          </Card>
        ))}
        <div class="flex flex-wrap items-center gap-3">
          <Button href={jobHref(round.jobId, 'interview', {}, 'rounds')} variant="secondary">
            {t('round.report.another')}
          </Button>
          <ConfirmAction action={`/practice/${round.id}/delete`} label={t('round.report.delete')} confirm={t('round.report.deleteConfirm')} variant="ghost" />
        </div>
      </div>
      {checking > 0 && <script type="module" dangerouslySetInnerHTML={{ __html: boot(round.id) }} />}
    </Layout>
  );
};

/** What was said to one question, the interviewer's follow-ups between, and its marks. */
const Answer: FC<{ round: StoredRound; answer: StoredAnswer; state: CheckState | null }> = ({ round, answer, state }) => {
  const turns = answer.turns ?? [{ asked: null, text: answer.answer }];
  const short = countWords(answer.answer) < MIN_ANSWER_WORDS;
  return (
    <div id={`a-${answer.id}`} class="mt-2 scroll-mt-4">
      <div class="space-y-2">
        {turns.map((turn) => (
          <div>
            {turn.asked && (
              <div lang={round.language} translate="no" class="text-note font-medium text-ink-muted">
                {followupLine(turn.asked, round.language)}
              </div>
            )}
            <blockquote translate="no" class="whitespace-pre-wrap break-words text-sm text-ink">
              {turn.text}
            </blockquote>
          </div>
        ))}
      </div>
      <DeliveryLine attempt={answer} />
      {answer.marks ? (
        <>
          <Marks marks={answer.marks} lang={answer.language} turns={answer.turns} />
          <AfterMarks jobId={round.jobId} attempt={answer} state={state} />
        </>
      ) : (
        state !== 'checking' && <p class="mt-2 text-note text-ink-muted">{t(short ? 'round.report.tooShort' : state === 'failed' ? 'round.report.failed' : 'round.report.notChecked')}</p>
      )}
      {state !== 'checking' && (
        <Disclosure summary={t('round.report.mend')} class="mt-3">
          <form method="post" action={`/practice/${round.id}/answers/${answer.id}`} class="mt-2 space-y-2">
            {turns.map((turn) => (
              <Textarea name="turn" rows={4} required maxlength={MAX_ANSWER_CHARS} lang={round.language} aria-label={turn.asked ? followupLine(turn.asked, round.language) : t('practice.answerLabel')}>
                {turn.text}
              </Textarea>
            ))}
            <Button size="sm">{t('practice.check')}</Button>
            <Hint>{t('round.report.mendHint')}</Hint>
          </form>
        </Disclosure>
      )}
    </div>
  );
};

const boot = (id: number): string => `
import { init } from '/static/pack-tab.mjs';
init({ url: '/practice/${id}/state', line: document.querySelector('[${PRACTICE_LINE}]'), every: ${REFRESH_MS} });
`;
