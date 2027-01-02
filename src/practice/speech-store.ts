import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, open, rename, rm, stat, statfs } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { config } from '../config';
import { DEFAULT_USER_AGENT } from '../http';
import { dataDirFor } from '../local/data-dir';
import { localInstall } from '../local/install';
import { logger } from '../logger';
import { allowedSource, PACK_BYTES, PACK_DIR, PACK_FILES, spaceNeeded, type PackFile } from './speech-pack';

/*
 * The speech model's files on this computer (ADR 0071): fetched on the
 * person's press, checked byte by byte, served back to their browser and
 * removed on another press. A file takes its own name only once it is what it
 * must be, so "every file is there" is the whole test of "installed".
 */

const MAX_REDIRECTS = 4;
/** A download that brings nothing for this long has stopped. */
const STALL_MS = 60_000;

export type SpeechProblem = 'space' | 'network' | 'changed' | 'disk';

export type SpeechState =
  /** A server with no folder to keep the files in (docs/ai-engines.md). */
  | { status: 'nowhere' }
  | { status: 'absent'; problem?: SpeechProblem; /** Some of the files are here: a download stopped on the way. */ partly: boolean }
  | { status: 'downloading'; done: number; total: number }
  | { status: 'installed' };

/** Where the files go: the folder the environment names, else the data folder of a local install. */
function packFolder(): string | null {
  const root = config.APPLYPACK_SPEECH_DIR || (localInstall() ? path.join(dataDirFor(process.platform, process.env, os.homedir()), 'speech') : '');
  return root ? path.join(root, PACK_DIR) : null;
}

/** The download at work in this process: one at a time, whoever pressed. */
let download: { done: number; stop: AbortController; ended: Promise<void> } | null = null;
/** Why the last one ended without the model, until the next press. */
let problem: SpeechProblem | undefined;

async function isHere(folder: string, file: PackFile): Promise<boolean> {
  const info = await stat(path.join(folder, file.name)).catch(() => null);
  return info?.isFile() === true && info.size === file.bytes;
}

async function missingFiles(folder: string): Promise<PackFile[]> {
  const here = await Promise.all(PACK_FILES.map((file) => isHere(folder, file)));
  return PACK_FILES.filter((_, i) => !here[i]);
}

export async function speechState(): Promise<SpeechState> {
  const folder = packFolder();
  if (!folder) return { status: 'nowhere' };
  if (download) return { status: 'downloading', done: download.done, total: PACK_BYTES };
  const missing = await missingFiles(folder);
  return missing.length === 0 ? { status: 'installed' } : { status: 'absent', problem, partly: missing.length < PACK_FILES.length };
}

class PackError extends Error {
  constructor(
    readonly problem: SpeechProblem,
    message: string,
  ) {
    super(message);
    this.name = 'PackError';
  }
}

/** The file's bytes from its address, following redirects only to the hosts the press agreed to. */
async function request(address: string, signal: AbortSignal): Promise<Response> {
  let url = address;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (!allowedSource(url)) throw new PackError('network', `the download was sent to ${new URL(url).host}`);
    const res = await fetch(url, { redirect: 'manual', signal, headers: { 'user-agent': DEFAULT_USER_AGENT } });
    const next = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null;
    if (!next) {
      if (!res.ok || !res.body) throw new PackError('network', `${new URL(url).host} answered ${res.status}`);
      return res;
    }
    await res.body?.cancel();
    url = new URL(next, url).href;
  }
  throw new PackError('network', 'too many redirects');
}

/** One file, written beside its place and moved into it only when its size and hash are the pinned ones. */
async function fetchFile(folder: string, file: PackFile, stop: AbortSignal, onBytes: (n: number) => void): Promise<void> {
  const target = path.join(folder, file.name);
  const part = `${target}.part`;
  await mkdir(path.dirname(target), { recursive: true });
  const stall = new AbortController();
  const signal = AbortSignal.any([stop, stall.signal]);
  let timer = setTimeout(() => stall.abort(), STALL_MS);
  const out = await open(part, 'w');
  try {
    const res = await request(file.url, signal);
    const hash = createHash('sha256');
    let got = 0;
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      clearTimeout(timer);
      timer = setTimeout(() => stall.abort(), STALL_MS);
      got += chunk.length;
      if (got > file.bytes) throw new PackError('changed', `${file.name} is larger than it should be`);
      hash.update(chunk);
      await out.write(chunk);
      onBytes(chunk.length);
    }
    if (got !== file.bytes || hash.digest('hex') !== file.sha256) throw new PackError('changed', `${file.name} is not the file it should be`);
    await out.close();
    await rename(part, target);
  } catch (err) {
    await out.close().catch(() => {});
    await rm(part, { force: true });
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function problemOf(err: unknown): SpeechProblem {
  if (err instanceof PackError) return err.problem;
  const code = (err as NodeJS.ErrnoException).code ?? '';
  if (code === 'ENOSPC') return 'space';
  return /^(EACCES|EPERM|EROFS|ENOENT|ENOTDIR|EIO)$/.test(code) ? 'disk' : 'network';
}

/**
 * Fetches what is missing, in this process's background; a second press while
 * it runs starts nothing. Files that finished before a cancel or a failure
 * are kept, so the next press goes on from there.
 */
export function startSpeechDownload(): void {
  const folder = packFolder();
  if (!folder || download) return;
  const mine = { done: 0, stop: new AbortController(), ended: Promise.resolve() };
  download = mine;
  problem = undefined;
  mine.ended = (async () => {
    await mkdir(folder, { recursive: true });
    const missing = await missingFiles(folder);
    mine.done = PACK_BYTES - missing.reduce((sum, file) => sum + file.bytes, 0);
    const disk = await statfs(folder);
    if (disk.bavail * disk.bsize < spaceNeeded(missing)) throw new PackError('space', 'not enough free space');
    for (const file of missing) await fetchFile(folder, file, mine.stop.signal, (n) => (mine.done += n));
    logger.info({ files: missing.length }, 'speech: model installed');
  })()
    .catch((err: unknown) => {
      if (mine.stop.signal.aborted) return;
      problem = problemOf(err);
      logger.warn({ err, problem }, 'speech: the model was not downloaded');
    })
    .finally(() => {
      download = null;
    });
}

/** Resolves once nothing is being written any more, so the next answer about the state is true. */
export async function cancelSpeechDownload(): Promise<void> {
  const running = download;
  running?.stop.abort();
  await running?.ended;
}

/** Deletes the files. False while they are being downloaded: cancel comes first. */
export async function removeSpeechModel(): Promise<boolean> {
  const folder = packFolder();
  if (!folder || download) return false;
  await rm(folder, { recursive: true, force: true });
  problem = undefined;
  return true;
}

/** One file as the browser reads it, or null when it is not here. */
export async function openSpeechFile(file: PackFile): Promise<ReadableStream<Uint8Array> | null> {
  const folder = packFolder();
  if (!folder || !(await isHere(folder, file))) return null;
  return Readable.toWeb(createReadStream(path.join(folder, file.name))) as ReadableStream<Uint8Array>;
}
