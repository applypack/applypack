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

/* Answers as people give them: «я» left out, one verb after another, a date in a case of its own. */

test('who tells of themselves in Ukrainian is not asked where they used it', () => {
  for (const answer of [
    "Я бекенд-розробник, працюю з PHP і Laravel уже дев'ять років. Зараз веду сервіс замовлень у невеликій команді, пишу API, дивлюся за базою і трохи допомагаю молодшим колегам з рев'ю їхнього коду щодня.",
    'Хочеться більших задач і команди, де є в кого вчитися. На теперішньому місці продукт уже стабільний, нового майже немає, і більшість часу йде на дрібні правки, які не дуже допомагають рости далі як інженеру.',
  ]) assert.equal(nextFollowup('about_you', answer, [], 'uk'), null, answer);
});

test('a Ukrainian answer about how one works, or about a thing one did, is asked only for its cost', () => {
  for (const answer of [
    'Спершу я дивлюся на метрики і шукаю, коли саме стало повільно. Потім запускаю профайлер на копії даних, знаходжу найдорожчий запит і перевіряю його план, а вже після цього вирішую, чи потрібен тут індекс, чи кеш.',
    'Найважчий баг був із подвійними платежами. Додав логування на кожен крок, побачив, що клієнт повторює запит після тайм-ауту. Зробив ключ ідемпотентності, і повторні запити почали повертати першу відповідь, а не створювати новий платіж у базі.',
  ]) assert.equal(nextFollowup('technical', answer, [], 'uk'), 'tradeoff', answer);
});

test('a clear Ukrainian story is not asked for one specific time or for whose work it was', () => {
  for (const answer of [
    "Був такий випадок: випустили нову форму оплати, і частина людей не могла її пройти. Я з'ясував, що ламався старий браузер, відкотив зміну, зв'язався з підтримкою і написав тест. Скарг більше не було.",
    'Минулої п`ятниці після мого релізу впали сповіщення. Знайшов причину за пів години, виправив і написав тест, а потім переніс перевірку в пайплайн, щоб вона йшла перед кожним релізом. Після того жодного разу таке не повторилося.',
    'На попередньому проєкті звіти рахувалися дуже довго. Я переписав сервіс на Node.js і додав кеш. Час зменшився з десяти хвилин до однієї, і аналітики перестали чекати на свої цифри щоранку, як було раніше.',
    'У нас білд тривав сорок хвилин. Ніхто про це не просив, але я розклав кроки паралельно, прибрав зайві залежності й допоміг команді перейти на новий раннер. Час скоротився до восьми хвилин.',
    'У березні треба було за тиждень вивчити Kafka. Я прочитав документацію, підняв її локально і переніс туди одну чергу. У підсумку всі події доходили, і ми перевели решту за місяць.',
    'Колега хотів переписати все з нуля, а я був проти. Я зібрав цифри, показав, де справді болить, і запропонував міняти по частинах. Ми так і зробили, після того більше не поверталися до цієї суперечки.',
  ]) assert.equal(nextFollowup('behavioral', answer, [], 'uk'), null, answer);
});

test('many of something is nobody\u2019s verb: a team\u2019s Ukrainian story is asked for the person\u2019s own part', () => {
  const team = 'Минулого року у нас було багато сервісів і процесів без тестів. Ми за кілька місяців покрили їх перевірками, домовилися про правила рев\u2019ю і прибрали більшість ручних кроків, тож після років безладу команда почала випускати зміни спокійно.';
  assert.equal(nextFollowup('behavioral', team, [], 'uk'), 'own_part');
  const things = 'Торік впала черга платежів. Сервіс зламався вночі, база переповнилася, моніторинг мовчав, а команда дізналася про все тільки зранку від клієнтів, які не могли оплатити свої замовлення вже кілька годин поспіль і дуже сердилися.';
  assert.equal(nextFollowup('behavioral', things, [], 'uk'), 'own_part');
});
