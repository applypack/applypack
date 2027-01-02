# 0071 — A spoken answer is heard by a model in the person's own browser

**Status:** Accepted (2027-01-01). Builds on
[0059](./0059-the-document-pane-draws-with-vendored-libraries.md),
[0069](./0069-known-phishing-hosts-are-an-opt-in-download.md) and
[0070](./0070-practice-answers-are-marked-on-the-persons-own-words.md).

## Context

A practice answer is written (ADR 0070), and an interview is spoken.
Saying an answer aloud shows what writing hides: the start that wanders,
the sentence that never ends. To mark a spoken answer something has to
write it down, and the recording of a voice is not ours to send anywhere.

Measured on one person's recordings in accented English: the browser's own
recogniser sends the voice to its vendor; a hearing model in Ollama lost
parts of an answer; Whisper large-v3-turbo wrote an 85-second answer with
about one word in six wrong, most of them small, and terms right once it
was told to expect them. On a graphics card, inside the browser (WebGPU), it
needs about three seconds for that answer. Without one it needs fifteen
seconds for every piece, which is no use.

## Decision

1. **The browser hears.** Whisper large-v3-turbo runs in a worker of the
   page, on the person's graphics card. The sound is held in that page's
   memory until it is words, and is never stored or sent, to us included.
   Each piece is read with the terms the question suggests. Told what to
   expect, the model skipped whole sentences in three pieces of nineteen,
   so a piece that came out short for its length is read once more without
   them, and the fuller reading is kept.
2. **One press fetches the model.** Nothing is downloaded before
   **Download · 595 MB**. The dashboard's own server fetches eight files at
   a pinned revision from `huggingface.co` (its files are served by
   `*.cdn.hf.co`) and the runtime from `cdn.jsdelivr.net`, follows a
   redirect to no other host, holds each file to a size and a SHA-256
   written in `practice/speech-pack.ts`, and gives it its name only then.
   The page still fetches from nobody but the dashboard. Settings →
   General → **Speech model** removes it.
3. **The words land in the answer box.** The transcript is not a step of
   its own: the words appear in the box as they are said, the person mends
   what was misheard and presses **Check my answer**, as with a typed one.
   A spoken answer is never checked before the person has seen its words.
4. **The person ends the answer.** A pause never does. **Done**, **Start
   over** and **Cancel** are the whole recorder; it stops by itself at four
   minutes. Cancel gives back what was typed before. An answer too short to
   mark is now kept as a draft instead of refused (ADR 0070, 7): a person
   who spoke twenty words does not say them again.
5. **The marker is told the words were heard by a machine**, so a mishearing
   is not held against the person. Under a spoken attempt stand its length,
   its words a minute and its longest pause: counted, never judged. Accent,
   pronunciation and the sound of a voice are not looked at.
6. **Only where it works.** The browser must hand out a graphics card with
   16-bit numbers that is no software stand-in; the worker times itself as
   it starts and says so when the computer is too slow. Everybody
   else keeps the box and one line that says why. English only, the one
   language measured.
7. **The worker has a policy of its own.** WebAssembly needs a permission
   the pages do not have and do not get: the worker's own response carries
   it, with `connect-src 'self'`, which holds a library that can fetch
   models by itself to this dashboard.

## Alternatives considered

- **The browser's built-in recogniser.** No download, but in Chrome the
  voice goes to Google. Not as a default, and not silently.
- **A speech server beside ApplyPack** (whisper.cpp, a Python service).
  Faster, and one more program to install; the gain is a second.
- **A smaller model.** Whisper's smaller sizes are made for clear native
  speech. The mistakes they add are the terms an answer is judged on.
- **A file of the library from a CDN.** Vendored and pinned instead, as
  ADR 0059 decided; only the 29 MB runtime comes with the model.
- **Keeping the files in the browser.** A second copy of 600 MB to save a
  second and a half a visit.
- **Checking right after the last word.** One press fewer, and the person is
  marked on "Microsoft devices". One word in six is too many for that.
- **Keeping the recording.** Nothing here listens to it again.

## Consequences

- Two libraries of 2 MB are vendored, and read before an upgrade.
- On Docker the files go to a volume of their own; `APPLYPACK_SPEECH_DIR`
  names another folder. A browser allows a microphone only on `localhost`
  or over https, so a dashboard opened by a plain address on the network
  can only be typed into.
- The words to expect come from the question, its prepared points, the
  comparison's keywords and the resume's skills. They help a term come out
  right; they can also pull a mumbled word towards a prepared one, which is
  one more reason the person reads the text first.
- The figures come from one fast laptop and one voice. A slower computer
  finds out on its first press.
