import { test } from 'node:test';
import assert from 'node:assert/strict';
import { practiceMarkdown } from './practice-export';

test('a round and a single answer, with what was asked again and the marks, and nothing of theirs read as markup', () => {
  const at = new Date('2027-01-02T10:00:00Z');
  const md = practiceMarkdown(
    [
      {
        round: 'behavioral',
        job: 'Engineer at Acme',
        createdAt: at,
        answers: [
          {
            question: 'Tell me about a release.',
            language: 'en',
            answer: 'It broke.\n\nI rolled it back.',
            turns: [{ asked: null, text: 'It broke.' }, { asked: 'result', text: 'I rolled it back.\n# really' }],
            marks: {
              parts: [{ part: 'episode', level: 2, quote: 'It broke', note: 'One release.' }, { part: 'result', level: null, quote: null, note: '' }],
              change: 'Say what changed.',
              worked: null,
              said: [],
              leftOut: ['The rollback plan'],
              claims: [{ said: 'It was the index', verdict: 'check', why: 'Nothing shows it.' }],
              unbacked: ['200'],
            },
            objection: 'It was a spike.',
            createdAt: at,
          },
        ],
      },
    ],
    [{ job: 'Engineer at Acme', question: 'Why us?', answer: 'The product.', language: 'en', turns: null, marks: null, objection: null, createdAt: at }],
    'UTC',
    at,
  );
  assert.match(md, /^# Interview practice — 2027-01-02\n/);
  assert.match(md, /## Your past work — Engineer at Acme, 2027-01-02/);
  assert.match(md, /> It broke\.\n\n\*.+\*\n\n> I rolled it back\.\n> \\# really/);
  assert.match(md, /- One real episode: solid\. One release\.\n  > It broke\n/);
  assert.match(md, /- You stated "It was the index": check\. Nothing shows it\.\n- Left out of the prepared points: The rollback plan\n- Not in the history or resume: 200\n/);
  assert.ok(!md.includes('The result:'));
  assert.match(md, /\nYou said of a check of it: It was a spike\.\n/);
  assert.match(md, /## One question — Engineer at Acme, 2027-01-02\n\n### Why us\?\n\n> The product\.\n$/);
});
