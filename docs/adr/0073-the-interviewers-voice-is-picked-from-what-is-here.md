# 0073 — The interviewer's voice is the best one already on the computer

**Status:** Accepted (2027-01-02). Builds on
[0072](./0072-a-practice-round-is-held-without-a-plan-call.md); amends its
point 8.

## Context

A round read its questions out with the best English voice the system had
(ADR 0072). Listened to on a new Mac, those voices rate two out of five:
"a bit like a robot". Somebody who is going to hear one for ten minutes
deserves better, and the better ones cost something: a download, memory, or
words sent to a company.

What was measured and heard on an Apple silicon Mac: Phonon, a 31-million
parameter English model that Ollama serves, takes 113 MB on disk and about
180 MB of memory, speaks the first sound within half a second and rated five
out of five in 24 of the 26 voices tried. Its weights are Apache 2.0. It runs
on Apple silicon only, in Ollama 0.40.9 or later. Chrome's online voices
rated four, need nothing, and send each line to Google.

## Decision

1. **One list of three, on the page where the round starts.** This
   computer's voice, a natural voice, the browser's online voice. Each says
   the same things in the same order: whether it is ready, what it costs,
   what it takes, where the words go. **Listen** says the same sentence in
   each; the natural one plays a recording, so it is heard before anything
   is fetched.
2. **With nothing chosen, the best voice already here speaks.** The natural
   one when the person's Ollama has it, else the system's. Nothing is ever
   downloaded, and no words are ever sent away, without a press.
3. **Ollama does the downloading.** The button asks the person's own Ollama
   for `phonon`; the page shows the megabytes and can cancel. ApplyPack
   contacts no new address. **Remove** is offered only for a voice fetched
   with that button: one the person put there is theirs.
4. **A voice that does not answer is replaced for that line** by the
   computer's own, and the page says so. The round never stops for it.
5. **The page cannot make it say other words.** It asks for the voice of a
   round; the server says the line the round stands at.
6. **Three speeds**, slower, normal, faster, by playback. One fixed voice
   for each kind of round, from the ones that passed. No list of 38 names.
7. **The list is not shown to somebody who types.** A browser that cannot
   run the speech model has silent rounds only.

## Alternatives considered

- **Ship a voice with the product.** A hundred megabytes for everyone, in
  every update, for something some people use.
- **Download the model ourselves and run it in the browser.** Other small
  models do that; the ones measured were slower to start or sounded worse,
  and the speech recogniser already holds the graphics card.
- **Cloud voices on the person's own key.** Not here. They would add new
  addresses and a second kind of bill, for a step above "five out of five".
- **Make the online voice the default where nothing better is.** It sends
  the words away. That is a choice to make, not to find out about.

## Consequences

- `AppSettings.practice` keeps the choice, the speed and whether the voice
  was fetched from here.
- On Windows, Linux and Intel Macs the list has two voices, and one sentence
  says where a better one exists.
- ApplyPack in Docker on a Mac finds the voice when the Mac's Ollama has it,
  and cannot offer the download: from inside it does not know the Mac.
  `ollama pull phonon` on the Mac does the same.
- A new version of the model may sound different; its voices are read from
  the installed model, and one that is gone falls back to its default.
