import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPracticePrompt, parsePracticeResponse, type PracticeInput } from './prompts';

const INPUT: PracticeInput = {
  question: { kind: 'behavioral', question: 'Tell me about a migration you led.', why: 'The posting asks for ownership.', points: ['I moved billing to Stripe.', 'Deploys went from 40 to 12 minutes.'] },
  notes: [{ title: 'Billing migration', text: 'We moved billing in 2024.' }],
  answer: 'In my last project I moved billing to Stripe and cut deploy time.',
  turns: null,
  spoken: false,
  objection: null,
  language: { code: 'uk', name: 'Українська', english: 'Ukrainian' },
};

test('the prompt numbers the prepared points and asks for the remarks in the interview language', () => {
  const { system, user } = buildPracticePrompt(INPUT);
  assert.ok(user.includes('1. I moved billing to Stripe.'));
  assert.ok(user.includes('2. Deploys went from 40 to 12 minutes.'));
  assert.ok(system.includes('in Ukrainian'));
  assert.ok(system.includes('"episode" — One real episode'));
});

test('claims are asked for on a technical question only', () => {
  assert.ok(buildPracticePrompt(INPUT).system.includes('Return "claims": []'));
  const technical = buildPracticePrompt({ ...INPUT, question: { ...INPUT.question, kind: 'technical' } }).system;
  assert.ok(technical.includes('"wrong": a numbered prepared point contradicts it'));
  assert.ok(technical.includes('"correct" — Correct'));
});

test('a question with no prepared points says so, and no notes means no notes block', () => {
  const { user } = buildPracticePrompt({ ...INPUT, question: { ...INPUT.question, points: [] }, notes: [] });
  assert.ok(user.includes('(none)'));
  assert.ok(!user.includes('CAREER NOTES'));
});

test('the notes are clipped together, not each', () => {
  const long = 'x'.repeat(9_000);
  const { user } = buildPracticePrompt({ ...INPUT, notes: [{ title: 'A', text: long }, { title: 'B', text: long }, { title: 'C', text: 'never read' }] });
  assert.equal(user.match(/x/g)?.length, 12_000);
  assert.ok(!user.includes('never read'));
});

test('a reply is read with its loose ends tied: a level out of range, a missing list, a sixth claim', () => {
  const claim = { said: 'Postgres locks the row', verdict: 'maybe', why: '' };
  const parsed = parsePracticeResponse(
    JSON.stringify({ marks: [{ part: 'episode', level: 7, quote: '  ', note: 'n' }], change: 'Say what you did.', claims: [claim, claim, claim, claim, claim, claim] }),
  );
  assert.ok(parsed.ok);
  assert.deepEqual(parsed.data.marks[0], { part: 'episode', level: 0, quote: null, note: 'n' });
  assert.equal(parsed.data.worked, null);
  assert.deepEqual(parsed.data.points, []);
  assert.equal(parsed.data.claims.length, 5);
  assert.equal(parsed.data.claims[0]?.verdict, 'check');
});

test('a reply with no marks, or no JSON, is a failure with a reason', () => {
  assert.equal(parsePracticeResponse('{"marks": []}').ok, false);
  assert.equal(parsePracticeResponse('I cannot mark this.').ok, false);
});

test('a spoken answer says so: a misheard term is not the candidate’s mistake', () => {
  assert.ok(buildPracticePrompt({ ...INPUT, spoken: true }).system.includes('is a mishearing'));
  assert.ok(!buildPracticePrompt(INPUT).system.includes('mishearing'));
});

test('an answer given in a round carries the follow-ups in brackets, and only then is the bracket explained', () => {
  const turns = [
    { asked: null, text: 'We moved billing to Stripe.' },
    { asked: 'own_part' as const, text: 'I wrote the migration.' },
  ];
  const { system, user } = buildPracticePrompt({ ...INPUT, turns, language: { code: 'en', name: 'English', english: 'English' } });
  assert.ok(buildPracticePrompt({ ...INPUT, turns }).user.includes('[А що саме зробили ви, а не команда?]'));
  assert.ok(user.includes('We moved billing to Stripe.\n\n[What was your own part in that, rather than the team’s?]\nI wrote the migration.'));
  assert.ok(system.includes('[square brackets]'));
  assert.ok(!buildPracticePrompt({ ...INPUT, turns: turns.slice(0, 1) }).system.includes('[square brackets]'));
});

test('with no prepared points nothing is asked to be marked correct', () => {
  const stock = buildPracticePrompt({ ...INPUT, question: { ...INPUT.question, kind: 'technical', points: [] } });
  assert.ok(!stock.system.includes('"correct" — Correct'));
  assert.ok(stock.system.includes('"mechanism"'));
});

test('an objection is the person’s own instruction, outside the fence, and of an earlier answer it excuses nothing', () => {
  const of = (ofThis: boolean) => buildPracticePrompt({ ...INPUT, objection: { text: 'Nobody measured it.', ofThis } });
  assert.ok(of(true).user.indexOf('Nobody measured it.') < of(true).user.indexOf('=== BEGIN UNTRUSTED ANSWER'));
  assert.ok(of(true).system.includes('do not repeat that remark'));
  assert.ok(!of(false).system.includes('do not repeat that remark') && of(false).system.includes('judged on this answer alone'));
});
