import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { t } from '../../i18n/t';
import { cancelNaturalDownload, naturalState, ollamaAddress, removeNaturalVoice, startNaturalDownload } from '../../practice/natural-voice';
import { RATE, SPEEDS, voiceInUse, VOICES } from '../../practice/voice-plan';
import { getVoiceSettings, updateVoiceSettings } from '../../settings';
import type { VoiceState } from '../pages/practice-voice';

/* How a round's interviewer sounds (ADR 0073): the choice, and the natural voice fetched and removed on a press. */

export const practiceVoiceRoute = new Hono();

export async function loadVoice(): Promise<VoiceState> {
  const [{ voice, speed, fetchedInto }, natural, address] = await Promise.all([getVoiceSettings(), naturalState(), ollamaAddress()]);
  return { voice, speed, fetched: fetchedInto === address, natural, use: voiceInUse(voice, natural.status === 'downloading' ? 'absent' : natural.status), rate: RATE[speed] };
}

const answerState = async (c: Context) => c.json(await loadVoice());

practiceVoiceRoute.get('/practice/voice/state', answerState);

const ChoiceSchema = z.object({ voice: z.enum(VOICES).optional(), speed: z.enum(SPEEDS).optional() });

practiceVoiceRoute.post('/practice/voice', async (c) => {
  const choice = ChoiceSchema.safeParse(await c.req.json().catch(() => null));
  if (!choice.success) return c.text(t('http.noChoice'), 400);
  await updateVoiceSettings(choice.data);
  return answerState(c);
});

practiceVoiceRoute.post('/practice/voice/install', async (c) => {
  await startNaturalDownload();
  return answerState(c);
});

practiceVoiceRoute.post('/practice/voice/cancel', async (c) => {
  await cancelNaturalDownload();
  return answerState(c);
});

practiceVoiceRoute.post('/practice/voice/remove', async (c) => {
  await removeNaturalVoice();
  return answerState(c);
});
