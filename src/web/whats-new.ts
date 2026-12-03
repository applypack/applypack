import { AsyncLocalStorage } from 'node:async_hooks';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseChangelog, type Release } from '../changelog';
import { isNewer } from '../versions';

/*
 * "What's new" (the menu's version line and /whats-new): the releases come
 * from the CHANGELOG.md this install shipped with — the checkout on a local
 * install, a copy in the image — so the page makes no request to anyone. A
 * missing file is an empty page, never an error.
 */

/** The page shows this many releases; the rest are a link away. */
export const RELEASES_SHOWN = 10;

let releases: Release[] | null = null;

export function shippedReleases(): Release[] {
  if (releases === null) {
    try {
      releases = parseChangelog(readFileSync(join(__dirname, '..', '..', 'CHANGELOG.md'), 'utf8'), RELEASES_SHOWN);
    } catch {
      releases = [];
    }
  }
  return releases;
}

/**
 * Whether the menu points at "What's new". `seen` is the release whose notes
 * were last opened. Never seen and setup not finished is a new install, where
 * everything is new and nothing needs saying; never seen on an install already
 * set up is one that was updated into this feature.
 */
export function hasUnseenRelease(seen: string | null, current: string, setupCompleted: boolean): boolean {
  return seen === null ? setupCompleted : isNewer(seen, current);
}

/** The releases the person has not opened yet: all after `seen`, or the running one alone when nothing was seen. */
export function isUnseen(version: string, seen: string | null, current: string): boolean {
  return seen === null ? version === current : isNewer(seen, version);
}

// One object per request, so the page that shows the notes can clear the menu's mark in the same answer.
const state = new AsyncLocalStorage<{ unseen: boolean }>();

export function withUnseenRelease<T>(unseen: boolean, fn: () => T): T {
  return state.run({ unseen }, fn);
}

/** Sync, for the layout; false outside a request. */
export function unseenRelease(): boolean {
  return state.getStore()?.unseen ?? false;
}

export function markReleaseSeen(): void {
  const store = state.getStore();
  if (store) store.unseen = false;
}
