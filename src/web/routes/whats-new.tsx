/** @jsxImportSource hono/jsx */
import { Hono } from 'hono';
import { APP_VERSION } from '../../app-version';
import { getDisplaySettings, setSeenVersion } from '../../settings';
import { WhatsNewPage } from '../pages/whats-new';
import { isUnseen, markReleaseSeen, shippedReleases } from '../whats-new';

export const whatsNewRoute = new Hono();

/**
 * The releases this install shipped with, the ones since the last visit
 * marked. Opening the page is what "seen" means, so the visit stores the
 * running version — the one write a GET makes here, and it spends nothing.
 */
whatsNewRoute.get('/whats-new', async (c) => {
  const { seenVersion } = await getDisplaySettings();
  const releases = shippedReleases().map((r) => ({ ...r, fresh: isUnseen(r.version, seenVersion, APP_VERSION) }));
  if (seenVersion !== APP_VERSION) await setSeenVersion(APP_VERSION);
  markReleaseSeen();
  return c.html(<WhatsNewPage releases={releases} version={APP_VERSION} />);
});
