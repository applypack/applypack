# 0076 — A practice interview can be held in Ukrainian

**Status:** Accepted (2027-01-02). Amends
[0071](./0071-a-spoken-answer-is-heard-in-the-browser.md) (6, English only)
and [0072](./0072-a-practice-round-is-held-without-a-plan-call.md) (10).

## Context

Questions can be prepared in Ukrainian since ADR 0065 and answered in
writing since ADR 0070; the round and the microphone knew English alone. An
answer that is misheard is marked for words nobody said, so a language is
offered only after it was measured. The line drawn in advance: more than one
word in four wrong, and it is not offered.

Measured with the model already downloaded for English, in the browser, on
four answers of about 45 words full of product names, read by the computer's
Ukrainian voice:

| | nothing told | the names told |
| --- | --- | --- |
| normal pace | 7.3 % | 5.0 % |
| room noise and echo | 8.4 % | 6.7 % |
| fast | 6.1 % | 5.0 % |

Telling the long words of the question, which helps in English, made it
worse: 11.4 % against 7.8 % on another set.

Ukrainian takes about two and a half of the model's tokens a word, twice what
English does, so the longest piece said fast needs more than the 200 it was
allowed: the limit is 300.

## Decision

1. **Ukrainian is offered beside English**, for a single answer and for a
   round, with the same model: nothing more to download.
2. **The language is chosen where the round is**, already set to the one the
   job's questions were prepared in, else the one prepared in last, else
   English. The interface's language does not decide it: somebody reading
   Ukrainian often has the interview in English. A warm-up goes on in the
   language practised last and does not ask.
3. **Written, not translated on the way.** The common questions, the
   greetings, the follow-ups and the rules that choose a follow-up exist in
   each language (`practice/rounds.ts`, `session.ts`, `followups.ts`). The
   rules read Ukrainian by its own grammar: "I" is often left out, before the
   first verb too, a past verb says who did it, and a present one says "I" by
   itself. Three things one did in a row are one story, whatever it is called.
   Somebody telling of themselves is never asked where they used it. A model
   still asks nothing.
4. **Only names are told to the speech model** in Ukrainian, with the
   keywords and skills, never the question's long words.
5. **The interviewer speaks with a Ukrainian voice of the computer or the
   browser.** The natural voice (ADR 0073) knows English alone and is not in
   the list. With no voice the questions are shown and not read out, and the
   page says so.
6. **A third language comes the same way**: a measurement, its lines, its
   rules. `practice/spoken.ts` is the list.

## Alternatives considered

- **Following the interface's language.** One choice fewer, and the wrong
  one for most people who read Ukrainian and apply abroad.
- **A natural Ukrainian voice.** The ones found are not free for every use,
  or need a server of their own.
- **Every language an interview can be prepared in.** The model hears them;
  nobody has checked how well, and the follow-up rules would not work.

## Consequences

- The figures come from a synthetic voice. Real speech has accents,
  half-words and English terms with Ukrainian endings; published tests of
  the same model on Ukrainian recordings report far more mistakes. That is
  why the words stay in the box to be read before anything is checked, and
  why a round's report lets each answer be mended.
- The rules are patterns, tried on some twenty-five written answers and on no
  recorded conversation. One they misread costs one question too many, never
  a mark.
- Windows and Linux have no Ukrainian voice until the person installs one.
