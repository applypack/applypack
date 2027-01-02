import { test } from 'node:test';
import assert from 'node:assert/strict';

interface Cutter {
  push(frame: Float32Array): Float32Array | null;
  finish(): { piece: Float32Array | null; spans: { from: number; to: number }[] };
  seconds(): number;
}

// Plain JS served as-is; node loads it the way the browser does.
// @ts-expect-error — no declaration file.
const pieces = import('./public/practice-pieces.mjs') as Promise<{ RATE: number; FRAME: number; createCutter(): Cutter }>;
// @ts-expect-error — no declaration file.
const heard = import('./public/practice-heard.mjs') as Promise<{
  unlikely(text: string, seconds: number): boolean;
  doubtful(text: string, seconds: number): boolean;
  chosen(prompted: string, plain: string, seconds: number): string | null;
  promptText(terms: string[], before: string): string;
  joinHeard(pieces: (string | null)[], gap: string): string;
}>;
// @ts-expect-error — no declaration file.
const page = import('./public/practice-answer.mjs') as Promise<{ clock(seconds: number): string; micProblem(err: unknown): string }>;

/** Talks `script` into a cutter: [seconds, level] stretches. Gives back the pieces' lengths in seconds. */
async function talk(script: [number, number][]) {
  const { RATE, FRAME, createCutter } = await pieces;
  const cutter = createCutter();
  const lengths: number[] = [];
  for (const [seconds, level] of script) {
    for (let i = 0; i < Math.round((seconds * RATE) / FRAME); i++) {
      const piece = cutter.push(new Float32Array(FRAME).fill(level));
      if (piece) lengths.push(piece.length / RATE);
    }
  }
  const last = cutter.finish();
  return { lengths, last: last.piece ? last.piece.length / RATE : null, spans: last.spans, total: cutter.seconds() };
}

const LOUD = 0.1;
const ROOM = 0.002;

test('a piece ends at the first pause after twelve seconds, never at one before', async () => {
  const { lengths, last } = await talk([[5, LOUD], [1, ROOM], [8, LOUD], [1, ROOM], [5, LOUD]]);
  assert.equal(lengths.length, 1);
  assert.ok(lengths[0]! > 14 && lengths[0]! < 14.5, `cut at ${lengths[0]}`);
  assert.ok(last !== null && Math.abs(lengths[0]! + last - 20) < 0.01, 'no sound is lost at the cut');
});

test('speech with no pause is cut by twenty-eight seconds, at its quietest moment', async () => {
  const { lengths } = await talk([[26.5, LOUD], [0.1, 0.05], [10, LOUD]]);
  assert.equal(lengths.length, 1);
  assert.ok(Math.abs(lengths[0]! - 26.5) < 0.1, `cut at ${lengths[0]}`);
});

test('a cough in a silent room is not sent to the model', async () => {
  const { lengths, last } = await talk([[3, ROOM], [0.2, LOUD], [20, ROOM]]);
  assert.deepEqual([...lengths, last], [null]);
});

test('a noisy room is measured, not taken for speech', async () => {
  const { spans } = await talk([[4, 0.02], [6, LOUD * 2], [3, 0.02], [5, LOUD * 2]]);
  assert.deepEqual(spans, [{ from: 4_000, to: 10_000 }, { from: 13_000, to: 18_000 }]);
});

test('a gap between words is no pause', async () => {
  const { spans } = await talk([[2, LOUD], [0.2, ROOM], [2, LOUD], [1, ROOM], [2, LOUD]]);
  assert.deepEqual(spans, [{ from: 0, to: 4_200 }, { from: 5_200, to: 7_200 }]);
});

test('text nobody could have said in that time, or a loop, is not believed', async () => {
  const { unlikely } = await heard;
  assert.equal(unlikely('We moved billing to a queue and it held through the whole of last winter.', 5), false);
  assert.equal(unlikely(Array.from({ length: 60 }, (_, i) => `word${i}`).join(' '), 8), true);
  assert.equal(unlikely('so we shipped it, so we shipped it, so we shipped it, so we shipped it.', 20), true);
  assert.equal(unlikely('It was very, very, very fast.', 4), false);
  assert.equal(unlikely('Yes, I did.', 0.6), false);
  assert.equal(unlikely('', 12), false);
});

test('a piece too short for its sound is read again without the prompt, and the reading that skipped nothing is kept', async () => {
  const { doubtful, chosen } = await heard;
  // The two readings of one real piece, 23 seconds of it.
  const skipped = 'So, in one of my previous projects, we used microservices earlier than we actually needed.';
  const whole = `Tell me about the technical decisions you made that you would make differently today. Take one to two minutes and stop to think when you need to. ${skipped}`;
  assert.equal(doubtful(skipped, 23), true);
  assert.equal(doubtful(whole, 23), false);
  assert.equal(chosen(skipped, whole, 23), whole);
  // Worded differently, not skipped: the reading that knew the terms stands.
  assert.equal(chosen('We used microservices earlier.', 'We used Microsoft devices earlier.', 6), 'We used microservices earlier.');
  const loop = 'so we shipped it, so we shipped it, so we shipped it, so we shipped it.';
  assert.equal(chosen(loop, whole, 23), whole);
  assert.equal(chosen(skipped, loop, 23), skipped);
  assert.equal(chosen(loop, loop, 23), null);
});

test('the model is told the terms, then the last words before the piece', async () => {
  const { promptText } = await heard;
  assert.equal(promptText(['Kafka', 'CI/CD'], ''), 'Terms: Kafka, CI/CD.');
  assert.equal(promptText([], 'and then we'), 'and then we');
  const long = Array.from({ length: 40 }, (_, i) => `w${i}`).join(' ');
  assert.equal(promptText(['Kafka'], long).split(' ').length, 2 + 25);
});

test('the pieces read as one answer, with the gap said where one was lost', async () => {
  const { joinHeard } = await heard;
  assert.equal(joinHeard(['We split it.', null, '', 'It held.'], '[gap]'), 'We split it. [gap] It held.');
});

test('the clock and the microphone’s troubles', async () => {
  const { clock, micProblem } = await page;
  assert.equal(clock(75.9), '1:15');
  assert.equal(clock(0), '0:00');
  assert.equal(micProblem({ name: 'NotAllowedError' }), 'browser.speak.micBlocked');
  assert.equal(micProblem({ name: 'NotFoundError' }), 'browser.speak.micMissing');
  assert.equal(micProblem(new Error('x')), 'browser.speak.micFailed');
});
