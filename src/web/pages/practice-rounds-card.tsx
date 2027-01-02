/** @jsxImportSource hono/jsx */
import type { RealQuestion } from '@prisma/client';
import type { FC } from 'hono/jsx';
import type { MessageKey } from '../../i18n/catalog';
import { formatNumber } from '../../i18n/format';
import { t } from '../../i18n/t';
import { DEFAULT_MINUTES, INTERVIEWS, ROUND_MINUTES, type Interview, type Round } from '../../practice/rounds';
import { MAX_REAL_CHARS } from '../../practice/real-questions';
import { SPOKEN, spokenName, type Spoken } from '../../practice/spoken';
import type { StoredRound } from '../../practice/store';
import { Button, Card, CardHeader, ConfirmAction, Disclosure, Hint, Select, Textarea, When } from '../ui';

/* Practice rounds on a job's Interview tab (ADR 0072): start one, read the ones held. */

export interface RoundsProps {
  jobId: number;
  /** What a real interview for this job asked, as the person wrote it down. */
  real: RealQuestion[];
  rounds: StoredRound[];
  suggested: Interview;
  /** The language offered first. */
  language: Spoken;
  /** The language the job's own questions were prepared in, when a round can be held in it: it asks those first. */
  prepared: Spoken | null;
  costHint: string;
  privacy: string;
}

export const ROUND_LABEL = {
  recruiter: 'round.kind.recruiter',
  behavioral: 'round.kind.behavioral',
  technical: 'round.kind.technical',
  warmup: 'round.kind.warmup',
} as const satisfies Record<Round, MessageKey>;

export const RoundsCard: FC<RoundsProps> = ({ jobId, real, rounds, suggested, language, prepared, costHint, privacy }) => (
  <Card id="rounds">
    <CardHeader title={t('round.title')} />
    <Hint class="mb-3">{prepared ? t('round.intro.own', { language: spokenName(prepared) }) : t('round.intro.stock')}</Hint>
    <form method="post" action={`/jobs/${jobId}/practice`} class="space-y-2">
      <div class="flex flex-wrap items-end gap-3">
        <RoundFields suggested={suggested} language={language} />
        <Button variant="violet">{t('round.start')}</Button>
      </div>
      <Hint>{privacy ? [t('round.cost'), costHint, privacy].filter(Boolean).join(' ') : t('round.noEngine')}</Hint>
    </form>
    {rounds.length > 0 && (
      <RoundList rounds={rounds} class="mt-4 border-t border-line" />
    )}
    <RealQuestions jobId={jobId} real={real} suggested={suggested} language={language} />
  </Card>
);

/** After the real one: what they asked, a line each, and the ones written down before (ADR 0077). */
const RealQuestions: FC<Pick<RoundsProps, 'jobId' | 'real' | 'suggested' | 'language'>> = ({ jobId, real, suggested, language }) => (
  <Disclosure summary={real.length > 0 ? t('real.kept', { n: real.length }) : t('real.open')} class="mt-4 border-t border-line pt-3">
    {real.length > 0 && (
      <ul class="mt-2 divide-y divide-line border-b border-line">
        {real.map((q) => (
          <li class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 py-2 text-sm">
            <span lang={q.language} translate="no" class="min-w-0 break-words text-ink">
              {q.question}
            </span>
            <ConfirmAction action={`/jobs/${jobId}/real-questions/${q.id}/delete`} label={t('real.delete')} confirm={t('real.deleteConfirm')} variant="ghost" />
          </li>
        ))}
      </ul>
    )}
    <form method="post" action={`/jobs/${jobId}/real-questions`} class="mt-3 space-y-3">
      <label class="block">
        <span class="block text-label text-ink">{t('real.label')}</span>
        <Textarea name="questions" rows={4} required maxlength={MAX_REAL_CHARS} class="mt-1.5" />
      </label>
      <div class="flex flex-wrap items-end gap-3">
        <KindAndLanguage suggested={suggested} language={language} />
        <Button variant="secondary">{t('real.save')}</Button>
      </div>
      <Hint>{t('real.hint')}</Hint>
    </form>
  </Disclosure>
);

const KindAndLanguage: FC<{ suggested: Interview; language: Spoken }> = ({ suggested, language }) => (
  <>
    <label class="block min-w-0">
      <span class="block text-label text-ink">{t('round.kind')}</span>
      <Select name="round" class="mt-1.5">
        {INTERVIEWS.map((round) => (
          <option value={round} selected={round === suggested}>
            {t(ROUND_LABEL[round])}
          </option>
        ))}
      </Select>
    </label>
    <label class="block">
      <span class="block text-label text-ink">{t('interview.language')}</span>
      <Select name="language" class="mt-1.5">
        {SPOKEN.map((code) => (
          <option value={code} selected={code === language} lang={code} translate="no">
            {spokenName(code)}
          </option>
        ))}
      </Select>
    </label>
  </>
);

/** Which kind, in which language, and how long. */
export const RoundFields: FC<{ suggested: Interview; language: Spoken }> = ({ suggested, language }) => (
  <>
    <KindAndLanguage suggested={suggested} language={language} />
    <label class="block">
      <span class="block text-label text-ink">{t('round.length')}</span>
      <Select name="minutes" class="mt-1.5">
        {ROUND_MINUTES.map((minutes) => (
          <option value={minutes} selected={minutes === DEFAULT_MINUTES}>
            {t('round.minutes', { n: minutes })}
          </option>
        ))}
      </Select>
    </label>
  </>
);

/** Rounds to go on with or to read; `job` names the job where a list holds several. */
export const RoundList: FC<{ rounds: readonly (StoredRound & { jobName?: string })[]; class?: string }> = ({ rounds, class: className = '' }) => (
  <ul class={`divide-y divide-line ${className}`}>
    {rounds.map((round) => (
      <li class="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-2 text-sm">
        <a href={`/practice/${round.id}`} class="font-medium text-accent-strong hover:underline">
          {t(ROUND_LABEL[round.round])}
        </a>
        {round.jobName && (
          <span translate="no" class="min-w-0 break-words text-ink">
            {round.jobName}
          </span>
        )}
        <span class="text-meta text-ink-faint">
          {round.endedAt ? t('round.answered', { n: round.answers.length, of: round.questions.length }) : t('round.unfinished')} · <When at={round.createdAt} />
        </span>
      </li>
    ))}
  </ul>
);

export const roundLength = (seconds: number): string => t('round.lasted', { n: Math.max(1, Math.round(seconds / 60)) });
export const roundPlace = (topic: number): string => formatNumber(topic + 1);
