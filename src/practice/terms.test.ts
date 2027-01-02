import { test } from 'node:test';
import assert from 'node:assert/strict';
import { learnedTerms, speechTerms } from './terms';

const NONE = { question: '', points: [], learned: [], keywords: [], skills: [], language: 'en' as const };

test('a Ukrainian question gives its names alone: its long words are everyday ones', () => {
  assert.deepEqual(speechTerms({ ...NONE, language: 'uk', question: 'Як ви переносили застосунок із PHP на Node.js?', keywords: ['мікросервіси'] }), ['PHP', 'Node.js', 'мікросервіси']);
});

test('the question and its points give their names first, then their long words, never the short ones', () => {
  const terms = speechTerms({
    ...NONE,
    question: 'How did you move the monolith from PHP to Node.js? What did Kafka change?',
    points: ['We split billing with PostgreSQL and CI/CD in place.', 'iOS clients kept the v2 contract, e.g. for payments, and I’d do it again.'],
  });
  assert.deepEqual(terms, ['PHP', 'Node.js', 'Kafka', 'PostgreSQL', 'CI/CD', 'iOS', 'v2', 'monolith', 'contract', 'payments']);
});

test('keywords and skills follow, each term once whatever its case', () => {
  assert.deepEqual(speechTerms({ ...NONE, question: 'Why did you choose Redis?', keywords: ['redis', 'event sourcing'], skills: ['Event Sourcing', 'Vue.js'] }), ['Redis', 'event sourcing', 'Vue.js']);
});

test('the list stays inside what the model reads, and a whole phrase is no term', () => {
  const many = Array.from({ length: 200 }, (_, i) => `term${i}`);
  const terms = speechTerms({ ...NONE, keywords: ['x'.repeat(41), ...many] });
  assert.ok(terms.length <= 60 && terms.join(', ').length <= 500);
  assert.equal(terms[0], 'term0');
});

test('a name the person put right is expected from then on, and a plain word is not', () => {
  const learned = learnedTerms([
    { heard: 'We moved from larval to coffee. It was slow.', answer: 'We moved from Laravel to Kafka. It was slower.' },
    { heard: 'I used Redis and a Kafka-based queue, GitHub\'s own.', answer: 'I used Redis, then a Kafka-based queue and GitHub\'s own.' },
  ]);
  assert.deepEqual(learned, ['Laravel', 'Kafka']);
  assert.deepEqual(speechTerms({ ...NONE, question: 'Why did you choose Postgres?', learned }), ['Postgres', 'Laravel', 'Kafka']);
});
