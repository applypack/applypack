import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextFollowup } from './followups';

const STORY =
  'At my last company we had an outage in the payment queue on a Friday. I found the message that kept failing, moved it aside and wrote a retry limit. I also told support what to say. The backlog went from forty thousand to zero in an hour.';

test('a story with its occasion, its own part and its result needs no follow-up', () => {
  assert.equal(nextFollowup('behavioral', STORY, []), null);
});

test('what is missing is asked for in the order an interviewer would notice it', () => {
  assert.equal(nextFollowup('behavioral', 'We fixed the queue.', []), 'short');
  const general = 'I always try to talk to people first, because most problems come from people not knowing what the others do, and then usually it gets better for everybody in the team over the time that follows.';
  assert.equal(nextFollowup('behavioral', general, []), 'occasion');
  const team = 'Last year we had an outage in the payment queue. We found the message that kept failing, we moved it aside and we wrote a retry limit, and we told support what to say to people who called us.';
  assert.equal(nextFollowup('behavioral', team, []), 'own_part');
  assert.equal(nextFollowup('behavioral', `${team} I wrote the limit and I deployed it.`, ['own_part']), 'result');
});

test('the same thing is not asked twice, and never more than two things', () => {
  assert.equal(nextFollowup('behavioral', 'We fixed it.', ['short']), 'occasion');
  assert.equal(nextFollowup('behavioral', 'We fixed it.', ['short', 'occasion']), null);
});

test('a technical answer is asked for its cost, and for where it was used', () => {
  const plain = 'An index keeps the values sorted in a tree, so the database walks down the tree and reads a few pages and not the whole table, and that is why a lookup stays fast when the table grows a lot.';
  assert.equal(nextFollowup('technical', plain, []), 'own_work');
  const used = `${plain} I added one to our orders table last year.`;
  assert.equal(nextFollowup('technical', used, []), 'tradeoff');
  assert.equal(nextFollowup('technical', `${used} The downside is that every write has to update it.`, []), null);
});
