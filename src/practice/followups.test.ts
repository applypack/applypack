import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextFollowup } from './followups';

const STORY =
  'At my last company we had an outage in the payment queue on a Friday. I found the message that kept failing, moved it aside and wrote a retry limit. I also told support what to say. The backlog went from forty thousand to zero in an hour.';

test('a story with its occasion, its own part and its result needs no follow-up', () => {
  assert.equal(nextFollowup('behavioral', STORY, [], 'en'), null);
});

test('what is missing is asked for in the order an interviewer would notice it', () => {
  assert.equal(nextFollowup('behavioral', 'We fixed the queue.', [], 'en'), 'short');
  const general = 'I always try to talk to people first, because most problems come from people not knowing what the others do, and then usually it gets better for everybody in the team over the time that follows.';
  assert.equal(nextFollowup('behavioral', general, [], 'en'), 'occasion');
  const team = 'Last year we had an outage in the payment queue. We found the message that kept failing, we moved it aside and we wrote a retry limit, and we told support what to say to people who called us.';
  assert.equal(nextFollowup('behavioral', team, [], 'en'), 'own_part');
  assert.equal(nextFollowup('behavioral', `${team} I wrote the limit and I deployed it.`, ['own_part'], 'en'), 'result');
});

test('the same thing is not asked twice, and never more than two things', () => {
  assert.equal(nextFollowup('behavioral', 'We fixed it.', ['short'], 'en'), 'occasion');
  assert.equal(nextFollowup('behavioral', 'We fixed it.', ['short', 'occasion'], 'en'), null);
});

test('a technical answer is asked for its cost, and for where it was used', () => {
  const plain = 'An index keeps the values sorted in a tree, so the database walks down the tree and reads a few pages and not the whole table, and that is why a lookup stays fast when the table grows a lot.';
  assert.equal(nextFollowup('technical', plain, [], 'en'), 'own_work');
  const used = `${plain} I added one to our orders table last year.`;
  assert.equal(nextFollowup('technical', used, [], 'en'), 'tradeoff');
  assert.equal(nextFollowup('technical', `${used} The downside is that every write has to update it.`, [], 'en'), null);
});

const STORY_UK =
  'На минулій роботі у п\u2019ятницю впала черга платежів. Я знайшов повідомлення, яке не оброблялося, відклав його вбік і написав обмеження на повтори. Підтримці я пояснив, що казати людям. За годину черга зменшилася з сорока тисяч до нуля.';

test('a Ukrainian story is read by the same rules, whoever tells it', () => {
  assert.equal(nextFollowup('behavioral', STORY_UK, [], 'uk'), null);
  const hers = STORY_UK.replace('знайшов', 'знайшла').replace('відклав', 'відклала').replace('написав', 'написала').replace('пояснив', 'пояснила');
  assert.equal(nextFollowup('behavioral', hers, [], 'uk'), null);
});

test('what a Ukrainian story leaves out is asked for', () => {
  assert.equal(nextFollowup('behavioral', 'Ми полагодили чергу.', [], 'uk'), 'short');
  const general = 'Я завжди намагаюся спершу поговорити з людьми, бо більшість проблем виникає тому, що люди не знають, що роблять інші, і зазвичай після розмови всім у команді стає трохи легше працювати далі разом і без зайвих сварок.';
  assert.equal(nextFollowup('behavioral', general, [], 'uk'), 'occasion');
  const team = 'Торік у нас впала черга платежів. Ми знайшли повідомлення, яке не оброблялося, ми відклали його вбік і написали обмеження на повтори, а ще ми пояснили підтримці, що казати людям, які телефонували нам того дня зі скаргами.';
  assert.equal(nextFollowup('behavioral', team, [], 'uk'), 'own_part');
  assert.equal(nextFollowup('behavioral', `${team} Я написав це обмеження і сам його випустив.`, ['own_part'], 'uk'), 'result');
});

test('a Ukrainian technical answer is asked for its use and its cost', () => {
  const plain = 'Індекс тримає значення відсортованими в дереві, тому база спускається деревом і читає кілька сторінок, а не всю таблицю, і саме через це пошук лишається швидким, навіть коли таблиця стає дуже великою і росте щодня.';
  assert.equal(nextFollowup('technical', plain, [], 'uk'), 'own_work');
  const used = `${plain} Торік я додав такий індекс до таблиці замовлень.`;
  assert.equal(nextFollowup('technical', used, [], 'uk'), 'tradeoff');
  assert.equal(nextFollowup('technical', `${used} Мінус у тому, що кожен запис його оновлює.`, [], 'uk'), null);
});
