import { z } from 'zod';
import { localAiBase } from '../ai-runtime';
import { logger } from '../logger';
import { getSettings, getVoiceSettings, updateVoiceSettings } from '../settings';
import { castVoice, NATURAL_MODEL, naturalStatus, pullLine, type NaturalStatus } from './voice-plan';
import type { Round } from './rounds';

/*
 * The natural voice, in the person's own Ollama (ADR 0073): whether it is
 * there, fetched on a press, removed on a press, and asked to say a line.
 * ApplyPack downloads nothing itself: Ollama does, when asked here.
 */

/** A server on this machine that has not answered in this long is not running. */
const ASK_MS = 1_500;
/** The first line waits for the model to load (measured: 3.4 s); a page that waits longer uses another voice. */
const SPEAK_MS = 10_000;
/** A download that brings nothing for this long has stopped. */
const STALL_MS = 60_000;

const TagsSchema = z.object({ models: z.array(z.object({ name: z.string() })) });
const VersionSchema = z.object({ version: z.string() });
const ShowSchema = z.object({ voices: z.array(z.string()).catch([]) });

export type NaturalState = { status: NaturalStatus; /** The last download ended without the voice. */ failed?: boolean } | { status: 'downloading'; done: number; total: number };

const CANCELLED = Symbol('cancelled');

/** The download at work in this process: one at a time, whoever pressed. */
let download: { done: number; total: number; stop: AbortController; ended: Promise<void> } | null = null;
let failed = false;

async function ask(path: string, init?: RequestInit & { timeoutMs?: number }): Promise<Response> {
  const { timeoutMs = ASK_MS, ...rest } = init ?? {};
  const res = await fetch(`${localAiBase((await getSettings()).localAiUrl)}${path}`, { signal: AbortSignal.timeout(timeoutMs), ...rest });
  if (!res.ok) throw new Error(`Ollama answered ${res.status} to ${path}`);
  return res;
}
const body = (value: unknown): RequestInit => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(value) });

async function ollama(): Promise<{ version: string; speaks: boolean } | null> {
  try {
    const [version, tags] = await Promise.all([ask('/api/version').then((r) => r.json()), ask('/api/tags').then((r) => r.json())]);
    const names = TagsSchema.parse(tags).models.map((m) => m.name.split(':')[0]);
    return { version: VersionSchema.parse(version).version, speaks: names.includes(NATURAL_MODEL) };
  } catch {
    return null;
  }
}

export async function naturalState(): Promise<NaturalState> {
  if (download) return { status: 'downloading', done: download.done, total: download.total };
  const status = naturalStatus({ platform: process.platform, arch: process.arch, ollama: await ollama() });
  return failed && status !== 'installed' ? { status, failed } : { status };
}

/** Reads what Ollama says as it fetches; resolves when it has the whole model. */
async function pull(running: NonNullable<typeof download>): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  const alive = () => {
    clearTimeout(timer);
    timer = setTimeout(() => running.stop.abort(new Error('the download stalled')), STALL_MS);
  };
  try {
    alive();
    const res = await ask('/api/pull', { ...body({ model: NATURAL_MODEL }), signal: running.stop.signal });
    const decoder = new TextDecoder();
    let rest = '';
    for await (const chunk of res.body ?? []) {
      alive();
      const lines = (rest + decoder.decode(chunk, { stream: true })).split('\n');
      rest = lines.pop() ?? '';
      for (const said of lines.map(pullLine)) {
        if (said === 'success') return;
        if (said && 'error' in said) throw new Error(said.error);
        if (said) Object.assign(running, said);
      }
    }
    throw new Error('Ollama stopped before the model was whole');
  } finally {
    clearTimeout(timer);
  }
}

/** Asks Ollama for the voice, in this process's background; a second press while it runs starts nothing. It is the voice chosen from then on. */
export function startNaturalDownload(): void {
  if (download) return;
  const mine = { done: 0, total: 0, stop: new AbortController(), ended: Promise.resolve() };
  download = mine;
  failed = false;
  mine.ended = pull(mine)
    .then(() => updateVoiceSettings({ voice: 'natural', fetched: true }))
    .catch((err: unknown) => {
      if (mine.stop.signal.reason === CANCELLED) return;
      failed = true;
      logger.warn({ err }, 'practice: the natural voice was not downloaded');
    })
    .finally(() => {
      download = null;
    });
}

/** Resolves once nothing is being fetched any more. Ollama keeps what it has, so the next press goes on from there. */
export async function cancelNaturalDownload(): Promise<void> {
  const running = download;
  running?.stop.abort(CANCELLED);
  await running?.ended;
}

/** Takes the voice out of Ollama when it was fetched from here; one the person put there themselves is theirs. */
export async function removeNaturalVoice(): Promise<boolean> {
  if (download || !(await getVoiceSettings()).fetched) return false;
  try {
    await ask('/api/delete', { ...body({ model: NATURAL_MODEL }), method: 'DELETE' });
  } catch (err) {
    logger.warn({ err }, 'practice: the natural voice was not removed');
    return false;
  }
  await updateVoiceSettings({ voice: null, fetched: false });
  return true;
}

/** The names the installed model answers to, asked once in the life of this process. */
let voices: Promise<string[]> | null = null;
function modelVoices(): Promise<string[]> {
  voices ??= ask('/api/show', body({ model: NATURAL_MODEL }))
    .then(async (res) => ShowSchema.parse(await res.json()).voices)
    .catch(() => {
      voices = null;
      return [];
    });
  return voices;
}

/** A line as sound (WAV), or null when the voice did not answer: the page then uses the computer's own. */
export async function sayNaturally(text: string, round: Round): Promise<ArrayBuffer | null> {
  try {
    const res = await ask('/v1/audio/speech', { ...body({ model: NATURAL_MODEL, voice: castVoice(round, await modelVoices()), input: text, response_format: 'wav' }), timeoutMs: SPEAK_MS });
    return await res.arrayBuffer();
  } catch (err) {
    logger.warn({ err }, 'practice: the natural voice did not answer');
    return null;
  }
}
