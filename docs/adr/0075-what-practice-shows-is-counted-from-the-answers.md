# 0075 — What practice shows about a person is counted from the answers, never stored

**Status:** Accepted (2027-01-02). Builds on
[0070](./0070-practice-answers-are-marked-on-the-persons-own-words.md),
[0072](./0072-a-practice-round-is-held-without-a-plan-call.md) and
[0074](./0074-practice-has-a-page-of-its-own.md).

## Context

Every practice answer is kept with its marks, and each report is read alone.
Nobody sees across ten of them that the result is missing again. The marks
themselves can be wrong, a good answer said aloud is lost for the next
application, and a product's name is misheard as often on Friday as it was on
Monday.

## Decision

1. **A skill is a part an answer is marked on.** The rubric's eleven parts
   are already there on every answer. Topics and situations would need a
   model to sort each question, for a list nobody asked for.
2. **Counted when it is read, and stored nowhere.** `practice/progress.ts`
   works from the stored marks. Deleting an answer or having it marked again
   changes the result by itself.
3. **What counts is said unprompted, on a question not tried that week.** A
   level of Solid or better holds only when its words came before any
   follow-up. The same question again within seven days of a try that counted
   is a second try.
4. **A habit needs three answers.** Weak in at least half of the latest ten,
   it is named as a count with a link to the latest one: "The result — weak,
   or only after a follow-up, in 5 of your last 9 answers". No score, no
   level of the person.
5. **One button: a warm-up of three common questions.** Two of the kind whose
   parts are due first and one of the next between them, each the one asked
   longest ago. A part is
   due 1, 3, 7, 14 or 30 days after it was last shown: two good answers
   running move it on, a weak one back to the first step. The list's wording
   never changes, so a person meets the same question a month later and can
   compare.
6. **A mark can be contradicted.** "These marks are wrong" takes a reason and
   has the answer checked again. The marks stay until a check has
   answered, and the reason is kept whether one does or not. It rides outside
   the fence, as the person's own instruction. For a later answer to that
   question it is only what they stated of their work: whether the new answer
   says it is judged anew. A level still needs words of the answer
   (`anchor.ts`); that the words carry it is the model's reading, as it always
   was, and the prompt tells it to ignore a level that is asked for.
7. **A told story becomes a note on a press**, in the person's words, through
   the form that adds any note (ADR 0065). Offered where the marks found a
   real episode or a fact of their own work.
8. **Names put right are expected next time.** A name that stands in an
   answer and not in what was heard joins the words the speech model is told
   to expect (ADR 0071). Read from the last fifty spoken answers.

## Alternatives considered

- **A spaced-repetition scheduler** (FSRS). It is fitted on thousands of
  reviews of small cards; a person has a handful of answers a skill.
- **A drill on one skill, a rating of one's own answers, a map of every
  skill.** Each is another screen to understand. The warm-up already goes to
  what is weakest.
- **Giving the habits to the model** in the next round. Rounds make no
  planning call (ADR 0072), and the follow-ups already ask for what is
  missing.
- **Filling the history by voice in a round of its own.** Point 7 covers the
  need where the story has just been told.

## Consequences

- One column, `practice_answer.objection`.
- "Correct" is never warmed up: a common question has no prepared points to
  be correct against.
- Somebody with fewer than three marked answers sees no card.
