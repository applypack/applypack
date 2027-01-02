# 0077 — Questions from a real interview are typed in and asked again

**Status:** Accepted (2027-01-02). Builds on
[0072](./0072-a-practice-round-is-held-without-a-plan-call.md) and
[0074](./0074-practice-has-a-page-of-its-own.md).

## Context

The best question to practise is one an interviewer has asked. A person comes
out of an interview knowing five of them, and ApplyPack had nowhere to put
them: the next round for that company asked the prepared and the common ones.
Nor did anything say that an interview was ahead and nothing was practised.

## Decision

1. **A box on the job's Interview tab**, folded: what they asked, one question
   a line, the kind of interview and its language. Code splits the lines. No
   model reads them, so it costs nothing and works with no engine.
2. **They are asked first** in the next round of that kind for the same job,
   until each has been answered. Questions on past work and technical ones
   come up for other jobs too, after that job's own prepared questions. A
   recruiter's stay with their job: most of them name the company.
3. **Kept until deleted**, one by one (`real_question`). They hold a dismissed
   posting from the monthly clean-up, as practice answers do: the person
   typed them. An offer France Travail withdraws is emptied instead of
   deleted when it has either (until now its answers went with it). **Delete everything** on the Practice page leaves them, as it
   leaves the history.
4. **One line in the daily recap**, once a job: an interview is ahead and
   nothing was practised for it. Only for a person who has practised before,
   only for a card moved to a stage between applied and an offer in the last
   14 days, three jobs at most. A card that has stood still for months says
   nothing about an interview. No setting: the recap has its own switch.

## Alternatives considered

- **A form with what went well and what stumped them.** More to fill in after
  a tiring hour, and nothing would read it.
- **Reading a typed story with a model to find the questions.** A call and a
  wait for what one line each gives.
- **A reminder with a time of its own.** ApplyPack does not know when the
  interview is, and a date to type is a setting nobody keeps up.
- **Cloud voices and a speech server's address.** New places for a voice or
  its words to go to. Not taken up here.

## Consequences

- A migration: `real_question`, and `job.practiceRemindedAt`.
- The recap is the only place the worker reads practice, with a query of its
  own: it imports nothing of `src/practice/`.
- A stage somebody named themselves counts as an interview stage, whatever it
  is called.
