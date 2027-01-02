/** @jsxImportSource hono/jsx */
import type { Child, FC } from 'hono/jsx';
import type { MessageKey } from '../../i18n/catalog';
import { t } from '../../i18n/t';
import type { NaturalState } from '../../practice/natural-voice';
import { NATURAL_MB, NATURAL_MEMORY_MB, NATURAL_OLLAMA, SPEEDS, type Speed, type Voice, type VoiceSettings } from '../../practice/voice-plan';
import { Button, Disclosure, Hint, Select } from '../ui';

/*
 * The interviewer's voices, each with what it takes and where the words go
 * (ADR 0073). public/practice-voices.mjs works the buttons, and shows the
 * online one only in a browser that has one.
 */

export interface VoiceState extends VoiceSettings {
  natural: NaturalState;
  /** The voice that speaks, and how fast. */
  use: Voice;
  rate: number;
}

const SPEED_LABEL = { slower: 'voice.speed.slower', normal: 'voice.speed.normal', faster: 'voice.speed.faster' } as const satisfies Record<Speed, MessageKey>;

export const VoicePicker: FC<VoiceState> = ({ voice, speed, fetched, natural, use }) => {
  const away = natural.status === 'absent' || natural.status === 'downloading';
  const ready = natural.status === 'installed';
  return (
    <div data-voices hidden>
      {/* Open while there is something to decide; a choice made folds it. */}
      <Disclosure summary={t('voice.title')} open={away && voice === null}>
        <fieldset class="mt-2 divide-y divide-line rounded-md border border-line">
          <legend class="sr-only">{t('voice.title')}</legend>
          <VoiceRow value="computer" label={t('voice.computer')} checked={use === 'computer'}>
            <span data-voice-facts="computer">{t('voice.computerFacts')}</span>
          </VoiceRow>
          {natural.status === 'wrong_computer' ? null : (
            <VoiceRow
              value="natural"
              label={t('voice.natural')}
              checked={use === 'natural'}
              disabled={!ready}
              extra={
                <>
                  <Button type="button" size="sm" variant="secondary" data-voice-do="install" hidden={natural.status !== 'absent'}>
                    {t('speech.download', { mb: NATURAL_MB })}
                  </Button>
                  <Button type="button" size="sm" variant="ghost" data-voice-do="cancel" hidden={natural.status !== 'downloading'}>
                    {t('speech.cancel')}
                  </Button>
                  <Button type="button" size="sm" variant="ghost" data-voice-do="remove" hidden={!(ready && fetched)}>
                    {t('voice.remove', { mb: NATURAL_MB })}
                  </Button>
                </>
              }
            >
              {natural.status === 'needs_ollama' ? t('voice.needsOllama', { version: NATURAL_OLLAMA }) : t('voice.naturalFacts', { memory: NATURAL_MEMORY_MB })}
              <progress data-voice-bar hidden aria-label={t('voice.natural')} class="mt-1.5 block h-2 w-full max-w-md accent-accent-strong" />
              <span data-voice-line role="status" class="block tabular-nums empty:hidden" />
            </VoiceRow>
          )}
          <VoiceRow value="online" label={t('voice.online')} checked={use === 'online'} hidden>
            <span data-voice-facts="online" />
          </VoiceRow>
        </fieldset>
        {natural.status === 'wrong_computer' && <Hint class="mt-2">{t('voice.wrongComputer')}</Hint>}
        <label class="mt-3 flex items-center gap-2 text-label text-ink">
          {t('voice.speed')}
          <span class="w-40">
            <Select name="speed" data-voice-speed>
              {SPEEDS.map((s) => (
                <option value={s} selected={s === speed}>
                  {t(SPEED_LABEL[s])}
                </option>
              ))}
            </Select>
          </span>
        </label>
      </Disclosure>
    </div>
  );
};

const VoiceRow: FC<{ value: Voice; label: string; checked: boolean; disabled?: boolean; hidden?: boolean; extra?: Child; children?: Child }> = ({ value, label, checked, disabled = false, hidden = false, extra, children }) => (
  <div data-voice={value} hidden={hidden}>
    <div class="flex flex-wrap items-start gap-x-3 gap-y-2 px-3.5 py-3">
      <label class="flex min-w-0 flex-1 basis-64 gap-2.5">
        <input type="radio" name="voice" value={value} checked={checked} disabled={disabled} class="mt-0.5 h-4 w-4 shrink-0 accent-accent-strong" />
        <span class="min-w-0">
          <span class="block text-label text-ink">{label}</span>
          <span data-ui="hint" class="block text-meta text-ink-faint">
            {children}
          </span>
        </span>
      </label>
      <span class="flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="secondary" data-voice-listen={value} aria-label={`${t('voice.listen')}: ${label}`}>
          {t('voice.listen')}
        </Button>
        {extra}
      </span>
    </div>
  </div>
);
