import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readMarks, settleReview, type SettleContext } from './anchor';
import type { PracticeReply } from './prompts';

const ANSWER = 'In my last project we moved billing to Stripe. I wrote the migration plan myself, and deploys went from 40 to 12 minutes. It took 90 days.';
const CTX: SettleContext = {
  kind: 'behavioral',
  answer: ANSWER,
  points: ['I moved billing to Stripe.', 'Deploys went from 40 to 12 minutes.', 'Nobody lost an invoice.'],
  sources: ['Billing migration: deploys went from 40 to 12 minutes.'],
};

function reply(over: Partial<PracticeReply>): PracticeReply {
  return { marks: [{ part: 'episode', level: 2, quote: 'we moved billing to Stripe', note: 'One project.' }], change: 'Say what was yours.', worked: null, points: [], claims: [], ...over };
}

test('a level stands on words of the answer, whatever their case and punctuation', () => {
  const marks = settleReview(reply({ marks: [{ part: 'episode', level: 2, quote: 'We moved billing, to STRIPE', note: 'One project.' }] }), CTX);
  assert.deepEqual(marks.parts[0], { part: 'episode', level: 2, quote: 'We moved billing, to STRIPE', note: 'One project.' });
});

test('a level whose quote the answer does not hold is not shown, and its note goes with it', () => {
  const marks = settleReview(reply({ marks: [{ part: 'result', level: 3, quote: 'revenue grew by a third', note: 'A clear measure.' }] }), CTX);
  assert.deepEqual(marks.parts.find((p) => p.part === 'result'), { part: 'result', level: null, quote: null, note: '' });
});

test('two words prove nothing, and a quote is matched on whole words', () => {
  const short = settleReview(reply({ marks: [{ part: 'own_part', level: 2, quote: 'I wrote', note: 'n' }] }), CTX);
  assert.equal(short.parts.find((p) => p.part === 'own_part')?.level, null);
  const inside = settleReview(reply({ marks: [{ part: 'own_part', level: 2, quote: 'wrote the migration pla', note: 'n' }] }), CTX);
  assert.equal(inside.parts.find((p) => p.part === 'own_part')?.level, null);
});

test('a long quote is cut at a word, so it is still found in the answer', () => {
  const long = Array.from({ length: 80 }, (_, i) => `word${i}`).join(' ');
  const quote = settleReview(reply({ marks: [{ part: 'episode', level: 2, quote: long, note: 'n' }] }), { ...CTX, answer: long }).parts[0]?.quote ?? '';
  assert.ok(quote.length <= 240 && ` ${long} `.includes(` ${quote} `));
});

test('Missing needs no quote, and a part the check skipped is not shown', () => {
  const marks = settleReview(reply({ marks: [{ part: 'result', level: 0, quote: null, note: 'No outcome.' }] }), CTX);
  assert.deepEqual(marks.parts.map((p) => [p.part, p.level]), [['episode', null], ['own_part', null], ['result', 0], ['answers_question', null]]);
});

test('a mark for a part of another kind of question is dropped', () => {
  const marks = settleReview(reply({ marks: [{ part: 'correct', level: 3, quote: 'we moved billing to Stripe', note: 'n' }] }), CTX);
  assert.ok(marks.parts.every((p) => p.part !== 'correct' && p.level === null));
});

test('a point is said only with words to show for it; left out only when the check says so', () => {
  const marks = settleReview(
    reply({
      points: [
        { n: 1, said: true, quote: 'we moved billing to Stripe' },
        { n: 2, said: true, quote: 'deploys got much faster' },
        { n: 3, said: false, quote: null },
        { n: 9, said: false, quote: null },
        { n: 3, said: true, quote: 'we moved billing to Stripe' },
      ],
    }),
    CTX,
  );
  assert.deepEqual(marks.said, [{ point: 'I moved billing to Stripe.', quote: 'we moved billing to Stripe' }]);
  assert.deepEqual(marks.leftOut, ['Nobody lost an invoice.']);
});

test('a figure the person\'s material does not state is named; one it states is not', () => {
  assert.deepEqual(settleReview(reply({}), CTX).unbacked, ['90']);
});

test('claims are read on a technical question only, and each must be the answer\'s own words', () => {
  const claims = [
    { said: 'deploys went from 40 to 12 minutes', verdict: 'right' as const, why: '', against: null },
    { said: 'Stripe retries every webhook forever', verdict: 'wrong' as const, why: 'It stops.', against: 1 },
  ];
  assert.deepEqual(settleReview(reply({ claims }), CTX).claims, []);
  assert.deepEqual(settleReview(reply({ claims }), { ...CTX, kind: 'technical' }).claims, [{ said: 'deploys went from 40 to 12 minutes', verdict: 'right', why: '' }]);
});

test('"wrong" needs a prepared point it contradicts; without one the person is told to check', () => {
  const said = 'deploys went from 40 to 12 minutes';
  const settle = (against: number | null) => settleReview(reply({ claims: [{ said, verdict: 'wrong', why: 'w', against }] }), { ...CTX, kind: 'technical' }).claims[0]?.verdict;
  assert.equal(settle(2), 'wrong');
  assert.equal(settle(null), 'check');
  assert.equal(settle(7), 'check');
});

test('a stored check reads back, and another shape reads as not checked', () => {
  const marks = settleReview(reply({}), CTX);
  assert.deepEqual(readMarks(JSON.parse(JSON.stringify(marks))), marks);
  assert.equal(readMarks({ parts: [{ part: 'episode', level: 5 }] }), null);
  assert.equal(readMarks(null), null);
});
