# 0074 — Practice has a page of its own, and one way to take it away

**Status:** Accepted (2027-01-02). Builds on
[0072](./0072-a-practice-round-is-held-without-a-plan-call.md); amends
[0065](./0065-interview-preparation-reads-the-persons-own-history.md),
which kept interview preparation on the job's page alone.

## Context

A round starts on a job's Interview tab: Jobs, the job, a tab, a card, a
button. Somebody who practises every other evening walks that way every time,
and cannot see in one place what was practised. Answers said in confidence
are also kept now, and nothing said where, or how to get rid of them.

## Decision

1. **`/practice`, in the menu under Tools, marked beta.** One form: the job,
   the kind, the length, **Start practising**. The job an interview is coming
   for is picked already, and its stage picks the kind, so the usual case is
   one press. A job's own page keeps its card.
2. **A round is always for a job.** Practice without one would need its own
   kind of round for the same common questions. With no job at all the page
   offers to paste one.
3. **The list offers forty jobs**: the ones on the board, saved, prepared or
   practised for, then the best matches. Any other starts from its page.
4. **What is kept is said where it is read**, in words true for every kind
   of install: ApplyPack's own database, nowhere else, gone with it.
5. **One file out.** `GET /practice/export.md` holds every round and answer with
   its marks, in Markdown, to read. It is not loaded back: an answer belongs
   to a job of this database, and a second format with a loader of its own
   would serve a move that copying the database does already.
6. **One button deletes all of it**, behind a question that says what stays:
   the history notes and the prepared questions.
7. **No settings tab.** The voice is chosen where the round starts
   (ADR 0073), the speech model is removed on Settings → General (ADR 0071),
   and nothing else about practice is a choice yet.

## Alternatives considered

- **A search box over every stored job**, as the other launchers have. People
  practise for the few jobs they are talking to.
- **Recordings of the answers.** Listening back is useful and a folder of
  one's own voice is a thing to guard. Nobody has asked; not built.
- **JSON beside the Markdown.** Two buttons to explain, and nothing reads it.

## Consequences

- The menu has one more item. The round and its report belong to it.
- Export and delete cover answers written on a job's page as well.
- The weekly cleanup leaves a dismissed posting that somebody practised for:
  the answers would go with it, and only the person deletes those.
