import { z } from 'zod';
import { isNewer } from '../versions';
import type { Round } from './rounds';

/*
 * How the interviewer sounds (ADR 0073). Pure: which voices there are, which
 * of them this computer can have, and which one speaks. Talking to the
 * person's Ollama is practice/natural-voice.ts; the voices of the system and
 * of the browser are the browser's own (public/practice-voice.mjs).
 */

/**
 * `computer`: a voice the system came with. `natural`: Phonon, in the person's
 * own Ollama. `online`: one the browser has a company's server speak.
 */
export const VOICES = ['computer', 'natural', 'online'] as const;
export type Voice = (typeof VOICES)[number];

export const SPEEDS = ['slower', 'normal', 'faster'] as const;
export type Speed = (typeof SPEEDS)[number];
/** How fast each plays; the browser keeps the pitch. */
export const RATE: Record<Speed, number> = { slower: 0.85, normal: 1, faster: 1.15 };

const VoiceSettingsSchema = z.object({
  /** Null until the person picks one: the best voice already here. */
  voice: z.enum(VOICES).nullable().catch(null),
  speed: z.enum(SPEEDS).catch('normal'),
  /** The Ollama the natural voice was downloaded into from here: the one it may be removed from. */
  fetchedInto: z.string().nullable().catch(null),
});
export type VoiceSettings = z.infer<typeof VoiceSettingsSchema>;

const DEFAULTS: VoiceSettings = { voice: null, speed: 'normal', fetchedInto: null };

export function readVoiceSettings(stored: unknown): VoiceSettings {
  const parsed = VoiceSettingsSchema.safeParse(stored);
  return parsed.success ? parsed.data : DEFAULTS;
}

/** Ollama's English speech model: 31 million parameters, Apache 2.0. Its siblings for other languages are not free for every use. */
export const NATURAL_MODEL = 'phonon';
export const NATURAL_MB = 113;
/** What it takes while it speaks, measured. */
export const NATURAL_MEMORY_MB = 180;
/** The first Ollama that speaks. */
export const NATURAL_OLLAMA = '0.40.9';

/** One voice a kind of round, out of the ones listened to and passed; a model without it speaks with its own default. */
const CAST: Record<Round, string> = { recruiter: 'Zoey', behavioral: 'Easton', technical: 'Harper', warmup: 'Zoey' };
export function castVoice(round: Round, has: readonly string[]): string {
  return has.includes(CAST[round]) ? CAST[round] : 'default';
}

/** What stands between this computer and the natural voice; `absent` is a press away. */
export type NaturalStatus = 'installed' | 'absent' | 'wrong_computer' | 'needs_ollama';

export function naturalStatus(facts: { platform: string; arch: string; ollama: { version: string; speaks: boolean } | null }): NaturalStatus {
  const { ollama } = facts;
  // Ollama may run on another machine than this process does (Docker on a Mac): a voice that is there is there.
  if (ollama?.speaks) return 'installed';
  if (facts.platform !== 'darwin' || facts.arch !== 'arm64') return 'wrong_computer';
  return ollama && !isNewer(ollama.version, NATURAL_OLLAMA) ? 'absent' : 'needs_ollama';
}

/** The voice that speaks: the one chosen while it is here, else the best that is. Never one that would have to be fetched, or that sends the words away unasked. */
export function voiceInUse(chosen: Voice | null, natural: NaturalStatus): Voice {
  if (chosen === 'online') return 'online';
  return chosen !== 'computer' && natural === 'installed' ? 'natural' : 'computer';
}

const PullLineSchema = z.object({ status: z.string().optional(), error: z.string().optional(), total: z.number().optional(), completed: z.number().optional() });

/** One line of what Ollama says while it fetches a model. Null for a line that is not one. */
export function pullLine(line: string): { done: number; total: number } | { error: string } | 'success' | null {
  let raw: unknown;
  try {
    raw = JSON.parse(line);
  } catch {
    return null;
  }
  const parsed = PullLineSchema.safeParse(raw);
  if (!parsed.success) return null;
  const { status, error, total, completed } = parsed.data;
  if (error !== undefined) return { error };
  if (status === 'success') return 'success';
  return total ? { done: completed ?? 0, total } : null;
}
