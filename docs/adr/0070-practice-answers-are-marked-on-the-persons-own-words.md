# 0070 — A practice answer is marked by a model and held to the person's own words by code

**Status:** Accepted (2027-01-01). Builds on
[0022](./0022-prompt-fences-for-untrusted-text.md),
[0060](./0060-an-engine-takes-the-tasks-it-is-given.md) and
[0065](./0065-interview-preparation-reads-the-persons-own-history.md).

## Context

The Interview tab lists the questions a posting is likely to bring and the
points the person can make from their own history (ADR 0065). Reading the
points is not the same as giving the answer: people find out in the
interview that what they say is a generality, names no part of their own
and ends without a result.

A model can read an answer against a rubric. Left alone it also flatters,
marks what the prepared points say instead of what the answer says, and
calls a claim wrong from its own memory. A mark nobody can check is worse
than no mark.

## Decision

1. **Under each prepared question, an answer in writing.** The person opens
   the question, writes the answer the way they would say it and presses
   **Check my answer**. There is no page of its own, no session and no
   setting. Every attempt is kept (`practice_answer`, one row an attempt),
   so a second try stands beside the first.
2. **One call marks it.** `practice-review` is a ledger feature of Resume
   analysis (ADR 0060) and reads the resume model slot. The prompt carries
   the question with its prepared points, the notes those points were built
   on and the answer; no resume, no posting, no earlier attempt. The call
   is tool-free and is spent on a press, never on a visit.
3. **Four parts a kind of question, four levels in words.** A behavioural
   answer is marked on one real episode, the person's own part, the result
   and whether it answers the question; a technical one on correctness, how
   it works, trade-offs and the person's own work; the other two kinds on
   answering the question, a fact behind it, fit to the role and brevity.
   The levels are Missing, Partial, Solid and Strong, each described by a
   sentence in the prompt. There is no number and no total: a page shows
   the four words.
4. **Code holds the reply to the answer** (`practice/anchor.ts`; gotcha 11
   and 18, applied here):
   - a level above Missing needs a quote that is in the answer, at least
     three words, compared on letters and digits; without one the part
     reads "Not shown" and its note is dropped;
   - a prepared point counts as said only with such a quote; "left out" is
     listed only when the model says so;
   - a claim is read on a technical question only, must be the answer's own
     words, and is "wrong" only when the model names the prepared point it
     contradicts; otherwise it reads "Check this yourself";
   - a figure the answer states and the notes, the resumes, the confirmed
     skills, the question and the posting do not is marked, as in ADR 0065.
5. **What changed between two tries is said by code**, from the stored
   levels, part by part. There is no "better" and no overall verdict.
6. **The answer is the person's own data.** It is kept in their database
   and goes with the job. The tab says, before the press, where the text
   goes to be checked: the engine that answers Resume analysis, or nowhere
   when that engine is a model on this computer. An attempt can be deleted.
   An attempt at a question a later preparation no longer asks is still
   listed, so nothing is kept out of sight.
7. **The check never blocks.** An answer under 25 words is refused before
   it is stored. When no engine answers, the answer stays and the tab says
   so; the same words sent again are the same attempt, not a second row.
   An answer no check has marked is a draft: the next one replaces it, and
   marks are stored only on the words the check read.

## Alternatives considered

- **A score out of 100.** A number invites comparison between answers to
  different questions and between runs of a model that does not repeat
  itself to the point. Four words a part are as much as the marking can
  carry.
- **Letting the model judge correctness from its own knowledge.** It is
  wrong often enough, and confident always. "Wrong" is reserved for a claim
  against the person's own prepared point; the rest is theirs to check.
- **A conversation with an interviewer.** More to build and harder to hold
  to the answer's words; a marker with no manner has nobody to be agreeable
  to. Left for a later decision.
- **Speech.** Saying an answer aloud is the natural next step and needs a
  speech model on the person's computer. It is a separate decision; this
  one is complete without it.
- **The shared progress page.** Every other AI action goes to it and comes
  back. A check takes half a minute and is repeated many times an evening,
  so the tab stays and asks a state route instead, as the Application pack
  tab does.

## Consequences

- The text of an answer leaves the computer only inside the call to the
  engine the person chose, and the tab says so next to the button.
- A check that is running is known to the dashboard's process only. After a
  restart an unmarked answer offers its button again.
- A preparation written again changes the questions. Attempts follow a
  question by its words, so a reworded question starts with none and its
  old attempts move under "from an earlier preparation".
- The marks are as consistent as the model. Two checks of one answer can
  differ by a level, which is why the same words are never checked twice
  on a repeated press.
