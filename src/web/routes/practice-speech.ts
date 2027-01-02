import { Hono, type Context } from 'hono';
import { t } from '../../i18n/t';
import { packFile } from '../../practice/speech-pack';
import { cancelSpeechDownload, openSpeechFile, removeSpeechModel, speechState, startSpeechDownload } from '../../practice/speech-store';
import { flashRedirect } from '../flash';

/*
 * The speech model of the spoken practice answers (ADR 0071): downloaded on a
 * press, handed to the person's own browser, removed on a press. The sound of
 * a voice never comes here — the browser hears it.
 */

export const practiceSpeechRoute = new Hono();

const FILES = '/practice/speech/files/';
const SETTINGS_ROW = '/settings?tab=general#speech';

const answerState = async (c: Context) => c.json(await speechState());

practiceSpeechRoute.get('/practice/speech/state', answerState);

practiceSpeechRoute.post('/practice/speech/install', async (c) => {
  startSpeechDownload();
  return answerState(c);
});

practiceSpeechRoute.post('/practice/speech/cancel', async (c) => {
  await cancelSpeechDownload();
  return answerState(c);
});

practiceSpeechRoute.post('/practice/speech/remove', async (c) =>
  (await removeSpeechModel()) ? flashRedirect(SETTINGS_ROW, 'ok', t('speech.flash.removed')) : flashRedirect(SETTINGS_ROW, 'warn', t('speech.flash.downloading')),
);

/** The files by the names the browser's library asks for; anything else is not here. */
practiceSpeechRoute.get(`${FILES}*`, async (c) => {
  const file = packFile(c.req.path.slice(FILES.length));
  const body = file && (await openSpeechFile(file));
  if (!file || !body) return c.text(t('http.notFound'), 404);
  return c.body(body, 200, {
    'Content-Type': file.name.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream',
    'Content-Length': String(file.bytes),
    // Not kept by the browser: a second copy of 600 MB. Not compressed on the way: they would not get smaller.
    'Cache-Control': 'no-store, no-transform',
  });
});
