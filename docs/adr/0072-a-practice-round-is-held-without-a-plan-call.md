# 0072 — A practice round asks prepared questions and follows up by counting

**Status:** Accepted (2027-01-02). Builds on
[0070](./0070-practice-answers-are-marked-on-the-persons-own-words.md) and
[0071](./0071-a-spoken-answer-is-heard-in-the-browser.md).

## Context

An answer can be written or said and then marked (ADR 0070, 0071), one
question at a time, when the person opens it. An interview does not go like
that: somebody else decides what comes next, asks again when an answer was
thin, and goes on. That is what people want to practise, and what they
cannot do alone.

The usual build is a model that plays the interviewer. It costs a call a
turn, makes the person wait for each one, and asks things nobody can check
beforehand. Two measurements decided against it. Six counting rules (is there an
occasion, an "I", a result, a cost) chose the follow-up a person would on
ten of the ten answers they were written for; two small local models chose
it on 55 % and 90 %, a cloud model got them all and took nine seconds a turn. And the marks the
person reads at the end exist already, one call an answer.

## Decision

1. **A round is a list of questions, made on the press without a model.**
   Three kinds (Recruiter screen, Your past work, Technical conversation)
   and three lengths (5, 10, 20 minutes; a question every two and a half).
   The job's own prepared questions of that kind come first, the ones never
   practised before the rest, and a list of common questions fills up what
   is left (`practice/rounds.ts`). A job with nothing prepared can be
   practised for too. The stage on the applications board picks the kind
   offered first.
2. **Follow-ups are counted, not generated** (`practice/followups.ts`): a
   very short answer, no occasion, no "I", no result, no cost, no own work,
   in that order, two at most for a question. Each is one fixed sentence.
3. **The server says what is asked.** The page holds no plan: it sends an
   answer with the place it was given at and gets the next line back. A
   repeated send is stored once, a reload comes back to the same question,
   and a round left half-way is finished later. One left before a word was
   said is not kept.
4. **No remarks during the round.** An interviewer gives none. Each answer
   is checked in the background as its question ends, so the report is
   usually ready when the round is.
5. **The report is the marks, put in order** (`practice/report.ts`): up to
   three things to change, weakest answer first, one thing that worked, then
   every question with what was said, follow-ups included. What was said only after
   a follow-up is labelled so: an interviewer may not have asked. There is
   no call for a summary, no total and no number.
6. **A misheard answer is mended in the report** and marked again. During
   the round the words are not shown: reading a transcript is not what an
   interview is, and the person would stop to edit. One exception: a piece
   nobody could make out is never sent as if it were said; the answer comes
   back in the box with the gap marked.
7. **Two ways to start, no settings.** *Start and answer out loud*: the
   question is read out, the microphone opens after it, and **Done**, Space
   or four seconds of silence after a three-two-one end the answer. *Start
   and type my answers*: the same round, silent, in any browser. One turns
   into the other at any question, and what was said stays: typing instead,
   hearing the question again, a pause or a failed save all keep it in the
   box. An answer for a place the round has left (a second window) is not
   stored, and the page says so and keeps the words.
8. **The interviewer is called an AI, and has no name and no face.** Its
   voice is the best English one installed on the computer. A browser's
   online voices are not used: they send the text away.
9. **A question with no prepared points is not marked for correctness.**
   There is nothing to hold it to but the model's memory (ADR 0070, 4).
10. **English only**, as in 0071: the questions, the follow-ups and the
    counting rules are English.

## Alternatives considered

- **A model writes each next question.** More varied, and a wait and a cost
  at every turn. The rules can be read, tested and corrected.
- **A planning call at the start and a summary call at the end.** The
  prepared questions are the plan; the marks are the summary.
- **Ending an answer on a shorter silence.** People stop for two or three
  seconds to think. Cutting one off is worse than a wait of four.
- **Showing the transcript after each answer.** Fewer misheard answers
  reach the marker, and the round turns into proofreading.
- **Interviewers with names and manners.** More theatre than practice, and
  a person invented for a real company.
- **Remarks after each answer as an option.** That is what the questions on
  the Interview tab are for.

## Consequences

- `practice_session` (the round: kind, length, its questions as they were,
  how far it got) and two columns on `practice_answer`: `sessionId` and
  `turns`, what was asked and what was said to it. Both go with the job.
- A round's answers are kept apart from the ones written under a prepared
  question; that list does not grow with every round.
- A round costs one call for each question answered with at least 25 words.
- The counting rules know the English they were written for. An answer that
  says its result in words they do not know is asked for the result.
