/** @jsxImportSource hono/jsx */
import type { FC } from 'hono/jsx';
import { t } from '../../i18n/t';
import { MAX_ANSWER_CHARS } from '../../practice/prompts';
import type { Asked } from '../../practice/session';
import { PACK_MB } from '../../practice/speech-pack';
import type { SpeechState } from '../../practice/speech-store';
import type { StoredRound } from '../../practice/store';
import type { FlashMessage } from '../flash';
import { jobHref } from '../job-tabs';
import { Layout } from '../layout';
import { Button, Card, ConfirmAction, Flash, Hint, Notice, PageHeader, Textarea } from '../ui';
import { ROUND_LABEL } from './practice-rounds-card';
import { VoicePicker, type VoiceState } from './practice-voice';

/*
 * A practice round being held (ADR 0072): one question at a time, and under
 * it the one thing the person does now. public/practice-call.mjs shows one
 * of the `data-view`s and hides the rest.
 */

export const PracticeCallPage: FC<{
  round: StoredRound;
  jobTitle: string;
  asked: Asked;
  speech: SpeechState | null;
  terms: string[][];
  voice: VoiceState;
  privacy: string;
  flash?: FlashMessage | null;
}> = ({ round, jobTitle, asked, speech, terms, voice, privacy, flash }) => (
  <Layout title={t('round.pageTitle', { round: t(ROUND_LABEL[round.round]) })} active="practice">
    <PageHeader title={t(ROUND_LABEL[round.round])} back={{ href: jobHref(round.jobId, 'interview'), label: jobTitle, labelIsData: true }}>
      {t('round.withAi')}
    </PageHeader>
    <Flash flash={flash} />
    <noscript>
      <Notice tone="warn">{t('round.noScript')}</Notice>
    </noscript>
    <Card class="max-w-3xl">
      <div class="flex flex-wrap justify-between gap-x-4 gap-y-1 text-note tabular-nums text-ink-faint">
        <span data-part="place" />
        <span data-part="time" />
      </div>
      <p data-view="asking listening busy typing over" hidden data-part="question" aria-live="polite" lang={round.language} translate="no" class="mt-3 break-words text-section text-ink" />

      <div data-view="start" hidden class="mt-3 space-y-3">
        <p class="text-sm text-ink">{t('round.howItGoes', { n: round.questions.length })}</p>
        <div class="flex flex-wrap gap-2">
          <Button type="button" data-part="startAloud" hidden>
            {t('round.startAloud')}
          </Button>
          <Button type="button" variant="secondary" data-part="startTyping">
            {t('round.startTyping')}
          </Button>
        </div>
        <div data-part="getModel" hidden class="space-y-2 rounded-md border border-line bg-surface-overlay/50 px-3.5 py-3">
          <p class="text-sm text-ink">{t('speech.needsModel')}</p>
          <Hint>{t('speech.needsModelHint', { mb: PACK_MB })}</Hint>
          <Button type="button" variant="secondary" data-part="download">
            {t('speech.download', { mb: PACK_MB })}
          </Button>
        </div>
        <div data-part="downloading" hidden class="space-y-1">
          <progress data-part="bar" aria-label={t('speech.model')} class="block h-2 w-full max-w-md accent-accent-strong" />
          <span data-part="progress" class="text-note tabular-nums text-ink-muted" />
        </div>
        <Hint>{[t('round.voiceStays'), privacy || t('round.noEngine')].join(' ')}</Hint>
        <VoicePicker {...voice} natural={round.language === 'en' ? voice.natural : null} />
      </div>

      <div data-view="asking" hidden class="mt-4">
        <div class="flex flex-wrap items-center gap-3 text-sm text-ink-muted">
          {t('round.speaking')}
          <Button type="button" variant="secondary" data-part="answerNow">
            {t('round.answerNow')}
          </Button>
        </div>
      </div>

      <div data-view="listening" hidden class="mt-4 space-y-3">
        <div class="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-ink">
          <span class="inline-flex items-center gap-2 font-medium">
            <span aria-hidden="true" class="h-2.5 w-2.5 rounded-full bg-danger" />
            {t('speech.listening')}
          </span>
          <span data-part="clock" class="tabular-nums text-ink-muted" />
          <span aria-hidden="true" class="h-1.5 w-24 overflow-hidden rounded-full bg-line">
            <span data-part="level" class="block h-full w-0 bg-ok" />
          </span>
          <span data-part="countdown" class="tabular-nums text-warn" />
        </div>
        <div class="flex flex-wrap gap-2">
          <Button type="button" data-part="done">
            {t('speech.done')}
          </Button>
          <Button type="button" variant="ghost" data-part="typeIt">
            {t('round.typeIt')}
          </Button>
        </div>
        <Hint>{t('round.listeningHint')}</Hint>
      </div>

      <form data-view="typing" hidden data-part="form" class="mt-4 space-y-2">
        <label class="block">
          <span class="block text-label text-ink">{t('practice.answerLabel')}</span>
          <Textarea data-part="box" rows={7} maxlength={MAX_ANSWER_CHARS} lang={round.language} class="mt-1.5" />
        </label>
        <div class="flex flex-wrap gap-2">
          <Button>{t('round.send')}</Button>
          <Button type="button" variant="secondary" data-part="sayIt" hidden>
            {t('speech.speak')}
          </Button>
        </div>
      </form>

      <p data-part="line" role="status" class="mt-3 text-note text-ink-muted empty:hidden" />

      <div data-part="controls" hidden class="mt-5 border-t border-line pt-4">
        <div class="flex flex-wrap items-center gap-2">
          <Button type="button" size="sm" variant="secondary" data-part="repeat">
            {t('round.repeat')}
          </Button>
          <Button type="button" size="sm" variant="secondary" data-part="skip">
            {t('round.skip')}
          </Button>
          <Button type="button" size="sm" variant="secondary" data-part="pause">
            {t('browser.round.pause')}
          </Button>
          <ConfirmAction action={`/practice/${round.id}/end`} label={t('round.end')} confirm={t('round.endConfirm')} variant="ghost" />
        </div>
      </div>
    </Card>
    <script type="module" dangerouslySetInnerHTML={{ __html: boot({ round, asked, speech, terms, voice: round.language === 'en' ? voice : { ...voice, use: 'computer' } }) }} />
  </Layout>
);

/** JSON inside a script: a `<` in a question must not close it. */
const boot = ({ round, asked, speech, terms, voice }: { round: StoredRound; asked: Asked; speech: SpeechState | null; terms: string[][]; voice: VoiceState }): string => `
import { init } from '/static/practice-call.mjs';
void init(${JSON.stringify({ id: round.id, language: round.language, asked, total: round.questions.length, minutes: round.minutes, seconds: round.seconds, speech: speech ?? { status: 'nowhere' }, terms, voice }).replace(/</g, '\\u003c')});
`;
