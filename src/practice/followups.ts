import type { QuestionKind } from '../interview/prompts';
import type { Spoken } from './spoken';

/*
 * What an interviewer asks next (ADR 0072). Pure. Chosen from
 * what can be counted in an answer's text, so it comes at once, costs
 * nothing and is the same for the same words. On the ten answers the rules
 * were written against they chose as well as the engines did; a real answer
 * they misread costs one question too many, never a mark.
 */

/** Under this an answer is a headline, whatever it says. */
const SHORT_WORDS = 30;
/** Something one did oneself ("I wrote", «я написав») this many times is a part of one's own. */
const OWN_ACTIONS = 2;
/** An interviewer moves on after this many: a third reads as an interrogation. */
const MAX_FOLLOWUPS = 2;

export const FOLLOWUPS = ['short', 'occasion', 'own_part', 'result', 'tradeoff', 'own_work'] as const;
export type Followup = (typeof FOLLOWUPS)[number];

const SAID: Record<Spoken, Record<Followup, string>> = {
  en: {
    short: 'Could you tell me a bit more about that?',
    occasion: 'Can you take one specific time that happened, and walk me through it?',
    own_part: 'What was your own part in that, rather than the team’s?',
    result: 'How did it end? What was different afterwards?',
    tradeoff: 'What does that approach cost you, and when would you not use it?',
    own_work: 'Where have you used that yourself?',
  },
  uk: {
    short: 'Можете розповісти про це трохи докладніше?',
    occasion: 'Згадайте, будь ласка, один конкретний випадок і розкажіть, як усе було.',
    own_part: 'А що саме зробили ви, а не команда?',
    result: 'Чим це закінчилося? Що після цього змінилося?',
    tradeoff: 'Чого вам коштує такий підхід і коли ви б його не обрали?',
    own_work: 'Де ви самі це застосовували?',
  },
};

export function followupLine(key: Followup, language: Spoken): string {
  return SAID[language][key];
}

/** "I" followed by what somebody thinks or saw happen is not something they did. */
const STANCE = new Set('think guess mean believe suppose feel know would could can always usually try was am had have followed watched remember like want'.split(' '));
const NUMBER = '(?:\\d|zero|one|two|three|four|five|six|seven|eight|nine|ten|twenty|thirty|forty|fifty|hundred|thousand|percent|normal|half)';
const RESULT = [
  new RegExp(`\\b(?:went|dropped|fell|rose|came|cut|reduced|down|back)\\b[^.]{0,40}\\b(?:to|from|under|below|by)\\b[^.]{0,25}\\b${NUMBER}`),
  /\b(?:since then|after that|from then on|as a result|which meant|so now)\b[^.]{0,80}(?:\d|\b(?:zero|no more|not see|never|percent|normal|all of them|every)\b)/,
  /\b(?:zero|no more|no further|did not see it again|never happened again)\b/,
  /\b(?:refunded|recovered|restored)\b[^.]{0,30}\b(?:all|every|\d)/,
];
const OCCASION = /\b(?:last (?:year|spring|summer|autumn|fall|winter|month|week)|years? ago|months? ago|on a (?:mon|tues|wednes|thurs|fri)day|at my last|in my last|in \d{4}|there was (?:an?|this) |once )\b|\b(?:i|we) (?:shipped|released|deployed|pushed|had an?)\b/;
const TRADEOFF = /\b(?:trade-?offs?|downsides?|drawbacks?|instead of|rather than|alternatives?|at the cost|costs? (?:us|you|more)|compared (?:to|with)|the price|not worth|would not use|wouldn't use|depends on)\b/;

interface Counted {
  words: number;
  own: number;
  figures: number;
  result: boolean;
  occasion: boolean;
  tradeoff: boolean;
}

/** `words` are lower-cased. */
const ownActions = (words: readonly string[]): number => words.filter((word, i) => word === 'i' && words[i + 1] !== undefined && !STANCE.has(words[i + 1]!)).length;

/* Ukrainian. `\b` knows Latin letters only, so a word's edges are written out. */

const word = (pattern: string): RegExp => new RegExp(`(?<!\\p{L})(?:${pattern})(?!\\p{L})`, 'u');
/** A verb in the past, said of one person: «знайшов», «написала», «подивився», «переніс», «допоміг». */
const DID_UK = /^[\p{L}']{2,}(?:[аиіїоуюя]в|вся|ла|лась|лася)$|(?:ніс|віз|міг|ліг)(?:ся)?$/u;
/** In -ів these are verbs; the rest are many of something: «сервісів», «років». */
const VERB_IN_IV = /(?:пов|дов|вів|умів|вмів|зумів|рів|лів|дів|стерпів|хотів)$/u;
const NOT_DONE_UK = new Set(
  'був була мав мала думав думала вважав вважала хотів хотіла знав знала міг могла почув почула відчував відчувала любив любила школа сила числа джерела правила вплив мотив актив прав справ слів днів'.split(' '),
);
/** What things do by themselves: «впала черга» names nobody's work. */
const HAPPENED_UK = /^(?:впа|ста|злама|з'яви|виник|поча|закінчи|зріс|зрос|зник|трапи|трива)/u;
/** Said of oneself as it is: «працюю», «пишу», «дивлюся». Nothing else in the language ends so, but for a few nouns. */
const DO_UK = /(?:аю|яю|юю|ую|їю|плю|блю|влю|млю)(?:с[яь])?$|^(?:пишу|веду|беру|кажу|дивлюс[яь]|роблюс?[яь]?)$/u;
const STANCE_DO_UK = new Set('думаю вважаю гадаю знаю маю намагаюся намагаюсь стараюся стараюсь люблю відчуваю пам\'ятаю сподіваюся сподіваюсь уявляю'.split(' '));
/** This many things one did are a story. */
const TOLD_ACTIONS_UK = 3;
/** Words a sentence opens with before the verb whose «я» is left out. */
const OPENERS_UK = new Set('і й а та але потім тоді далі спершу спочатку також ще одразу відразу згодом нарешті тому отже після цього того'.split(' '));
const NUMBER_UK = '(?:\\d|нуля|один|одного|одної|два|двох|три|трьох|чотири|чотирьох|п.ят|шіст|шест|сім|сем|вісім|восьм|дев.ят|десят|двадцят|тридцят|сорок|сто|тисяч|відсот|половин)';
const RESULT_UK = [
  new RegExp(`(?<!\\p{L})(?:впа|зріс|зрос|знизи|зменши|скороти|збільши|прискори|пришвидши)\\p{L}*[^.]{0,60}(?<!\\p{L})(?:до|на|з|із|від|у|в)(?!\\p{L})[^.]{0,25}(?<!\\p{L})${NUMBER_UK}`, 'u'),
  /(?<!\p{L})(?:після (?:цього|того)|відтоді|з того часу|у підсумку|в підсумку|в результаті|у результаті|завдяки цьому)(?!\p{L})[^.]{0,80}(?:\d|більше не|жодн|ніколи|відсот|усі|всі|кожн)/u,
  /(?<!\p{L})(?:більше не \p{L}+(?:в|вся|ла|лася|ло|лося|ли|лися)|жодного разу|жодної (?:скарги|помилки)|вчасно)(?!\p{L})/u,
  /(?<!\p{L})(?:повернули|відновили)(?!\p{L})[^.]{0,30}(?:усі|всі|\d)/u,
];
const WHEN_UK = '(?:рок|рік|міся|тижд|тижн|літ|весн|осен|осін|зим|понеділ|вівтор|серед|четвер|п\'ятниц|субот|неділ|робот|робоч|місц|проєкт|проект|компан|посад|команд|замовник)\\p{L}*';
const MONTH_UK = '(?:січні|лютому|березні|квітні|травні|червні|липні|серпні|вересні|жовтні|листопаді|грудні)';
const OCCASION_UK = word(
  `(?:минул|попередн|останн|колишн)\\p{L}+ (?:місці )?${WHEN_UK}|торік|(?:рік|роки|років|місяць|місяці|місяців|тиждень|тижні|тижнів) тому|через (?:\\p{L}+ )?(?:рік|роки|років|місяць|місяці|місяців|тиждень|тижні|тижнів|день|дні|днів)|[ву] (?:понеділок|вівторок|середу|четвер|п'ятницю|суботу|неділю)|[ву] ${MONTH_UK}|[ву] \\d{4}|(?:був|була|було|стався|трапився) (?:\\p{L}+ )?(?:випадок|історія|ситуація|момент)|одного (?:разу|дня)|якось|колись|[ву] нас (?:\\p{L}+ ){0,2}\\p{L}+(?:в|вся|ла|ло|лася|лась|лося|лось)|(?:я|ми) (?:випусти|задеплої|запусти)\\p{L}+`,
);
const TRADEOFF_UK = /(?<!\p{L})(?:компроміс|недолік|мінус|натомість|замість|альтернатив|порівнян|дорожч|ціною|ціна|не варто|не обрав|не обрала|не використовував|не використовувала|залежить від|зате(?!\p{L}))/u;

/** «я» is dropped after the first verb, and often before it: a sentence that opens with a verb is the person's as well. */
function ownActionsUk(text: string): { did: number; does: number } {
  let done = 0;
  let does = 0;
  for (const sentence of text.split(/[.!?](?=\s|$)|\n/)) {
    const words: string[] = sentence.match(/[\p{L}']+/gu) ?? [];
    const did = words.filter((w) => DID_UK.test(w) && !NOT_DONE_UK.has(w) && !HAPPENED_UK.test(w) && (!w.endsWith('ів') || VERB_IN_IV.test(w)));
    const opening = words.find((w) => !OPENERS_UK.has(w));
    if (words.includes('я') || (opening !== undefined && did.includes(opening))) done += did.length;
    does += words.filter((w) => DO_UK.test(w) && !STANCE_DO_UK.has(w)).length;
  }
  return { did: done, does };
}

function counted(text: string, language: Spoken): Counted {
  const lower = text.toLowerCase().replace(/[’ʼ‘`′]/g, "'");
  const words = lower.match(/[\p{L}\p{N}']+/gu) ?? [];
  const uk = language === 'uk';
  const theirs = uk ? ownActionsUk(lower) : null;
  return {
    words: words.length,
    own: theirs ? theirs.did + theirs.does : ownActions(words),
    figures: words.filter((w) => /\d/.test(w)).length,
    result: (uk ? RESULT_UK : RESULT).some((pattern) => pattern.test(lower)),
    // Somebody who did this, then that, then that is telling of one time, whatever they call it.
    occasion: (uk ? OCCASION_UK : OCCASION).test(lower) || (theirs !== null && theirs.did >= TOLD_ACTIONS_UK),
    tradeoff: (uk ? TRADEOFF_UK : TRADEOFF).test(lower),
  };
}

/** The follow-up an answer calls for, or null when the interviewer moves on. `asked` holds the ones this question already had. */
export function nextFollowup(kind: QuestionKind, answer: string, asked: readonly Followup[], language: Spoken): Followup | null {
  if (asked.length >= MAX_FOLLOWUPS) return null;
  const c = counted(answer, language);
  const wanted: readonly (readonly [Followup, boolean])[] =
    kind === 'behavioral'
      ? [
          ['short', c.words < SHORT_WORDS],
          ['occasion', !c.occasion && c.figures === 0],
          ['own_part', c.own < OWN_ACTIONS],
          ['result', !c.result],
        ]
      : kind === 'technical'
        ? [
            ['short', c.words < SHORT_WORDS],
            ['own_work', c.own === 0 && !c.occasion],
            ['tradeoff', !c.tradeoff],
          ]
        : [
            ['short', c.words < SHORT_WORDS],
            // English only: who tells of themselves in Ukrainian leaves «я» out, and «Де ви самі це застосовували?» answers nothing they said.
            ['own_work', language === 'en' && c.own < OWN_ACTIONS && c.figures === 0 && kind === 'about_you'],
          ];
  return wanted.find(([key, missing]) => missing && !asked.includes(key))?.[0] ?? null;
}
