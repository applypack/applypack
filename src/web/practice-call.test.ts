import { test } from 'node:test';
import assert from 'node:assert/strict';

interface Voice {
  name: string;
  lang: string;
  localService: boolean;
}

// @ts-expect-error — plain JS served as-is, no declaration file.
const voice = import('./public/practice-voice.mjs') as Promise<{ pickVoice(voices: Voice[], language: string, online?: boolean): Voice | null; companyOf(voice: Voice): string | null; sentencesOf(text: string): string[] }>;
// @ts-expect-error — plain JS served as-is, no declaration file.
const call = import('./public/practice-call.mjs') as Promise<{ countdown(quietFor: number): number | null }>;
// @ts-expect-error — plain JS served as-is, no declaration file.
const pieces = import('./public/practice-pieces.mjs') as Promise<{ FRAME: number; createCutter(): { push(frame: Float32Array): unknown; quietFor(): number } }>;

const local = (name: string, lang = 'en-US'): Voice => ({ name, lang, localService: true });

test('the interviewer speaks with the best voice of this computer, never with a server’s', async () => {
  const { pickVoice } = await voice;
  const google: Voice = { name: 'Google US English', lang: 'en-US', localService: false };
  assert.equal(pickVoice([google], 'en'), null);
  assert.equal(pickVoice([google, local('Zarvox'), local('Grandma (English (US))')], 'en'), null);
  assert.equal(pickVoice([local('Albert'), local('Samantha'), local('Ava (Premium)'), local('Allison (Enhanced)')], 'en')?.name, 'Ava (Premium)');
  assert.equal(pickVoice([local('Daniel', 'en-GB'), local('Samantha', 'en_US')], 'en')?.name, 'Samantha');
  assert.equal(pickVoice([local('Lesya', 'uk-UA')], 'en'), null);
  assert.equal(pickVoice([local('Samantha'), local('Lesya', 'uk_UA')], 'uk')?.name, 'Lesya');
});

test('an online voice is found only when it is asked for, with the company that speaks it', async () => {
  const { pickVoice, companyOf } = await voice;
  const google: Voice = { name: 'Google US English', lang: 'en-US', localService: false };
  const edge: Voice = { name: 'Microsoft Ava Online (Natural) - English (United States)', lang: 'en-US', localService: false };
  assert.equal(pickVoice([local('Samantha'), google], 'en', true), google);
  assert.equal(pickVoice([google, edge], 'en', true), edge);
  assert.deepEqual([google, edge, local('Ava')].map(companyOf), ['Google', 'Microsoft', null]);
});

test('a line is said a sentence at a time, and nothing of it is lost', async () => {
  const { sentencesOf } = await voice;
  assert.deepEqual(sentencesOf('Hello. How are you? Tell me more'), ['Hello.', 'How are you?', 'Tell me more']);
  assert.deepEqual(sentencesOf(''), []);
});

test('silence is counted down for three seconds before it ends an answer', async () => {
  const { countdown } = await call;
  assert.deepEqual([0, 0.9, 1, 2.5, 3.2, 4, 9].map(countdown), [null, null, 3, 2, 1, 0, 0]);
});

test('quiet is counted from the last words; before the first ones, and for a click, it is not', async () => {
  const { createCutter, FRAME } = await pieces;
  const cutter = createCutter();
  const say = (level: number, seconds: number) => {
    for (let i = 0; i < seconds * 50; i++) cutter.push(new Float32Array(FRAME).fill(level));
  };
  say(0.001, 6);
  assert.equal(cutter.quietFor(), 0);
  say(0.1, 2);
  assert.equal(cutter.quietFor(), 0);
  say(0.001, 2);
  assert.ok(Math.abs(cutter.quietFor() - 2) < 0.05);
  say(0.1, 0.04);
  say(0.001, 1);
  assert.ok(cutter.quietFor() > 2.9, 'a click does not start the answer again');
  say(0.1, 0.5);
  assert.equal(cutter.quietFor(), 0);
});
