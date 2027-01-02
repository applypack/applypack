/*
 * A spoken answer cut into pieces as it is said (ADR 0071). The speech model
 * reads at most thirty seconds at a time, and a cut inside a word costs the
 * word — so a piece ends at a pause. Pure; tested from
 * src/web/practice-ears.test.ts.
 */

export const RATE = 16_000;
/** Twenty milliseconds: the grain everything here is counted in. */
export const FRAME = 320;
const FRAME_MS = 20;
const SECOND = 1000 / FRAME_MS;

/** A piece may end at the first pause after this. */
const MIN_PIECE = 12 * SECOND;
/** And ends here at the latest, at the quietest moment of the last two seconds. */
const MAX_PIECE = 28 * SECOND;
const LOOK_BACK = 2 * SECOND;
/** This long without speech is a pause between phrases, not a gap between words. */
const PAUSE = 0.4 * SECOND;
/** Less speech than this is a cough or a click: a model asked about it makes words up. */
const MIN_SPEECH = 0.5 * SECOND;
/** A sound shorter than this is a key or a cup, not the person going on. */
const MIN_VOICE = 0.1 * SECOND;

/**
 * Quiet is measured against the room: three times its own noise, never less
 * than QUIET_FLOOR — and never more than a third of the voice, or somebody
 * who speaks without a pause would be taken for the noise.
 */
const ROOM_FACTOR = 3;
const QUIET_FLOOR = 0.012;
/** How often the room is measured again. */
const MEASURE_EVERY = SECOND / 2;

function levelOf(frame) {
  let sum = 0;
  for (const v of frame) sum += v * v;
  return Math.sqrt(sum / frame.length);
}

/** The level at or under which a frame holds no speech. */
function quietLevel(levels) {
  const sorted = [...levels].sort((a, b) => a - b);
  const tenth = Math.floor(sorted.length / 10);
  return Math.max(QUIET_FLOOR, Math.min(sorted[tenth] * ROOM_FACTOR, sorted[sorted.length - 1 - tenth] / ROOM_FACTOR));
}

/** When there was speech, in milliseconds: pauses shorter than PAUSE belong to the phrase around them. */
function speechSpans(levels, quiet) {
  const spans = [];
  levels.forEach((level, i) => {
    if (level <= quiet) return;
    const last = spans[spans.length - 1];
    if (last && i - last.to < PAUSE) last.to = i + 1;
    else spans.push({ from: i, to: i + 1 });
  });
  return spans.map((s) => ({ from: s.from * FRAME_MS, to: s.to * FRAME_MS }));
}

function joined(frames) {
  const out = new Float32Array(frames.length * FRAME);
  frames.forEach((frame, i) => out.set(frame, i * FRAME));
  return out;
}

/**
 * Takes the sound a frame at a time. `push` gives back a piece when one has
 * just ended, else null; `finish` the last one and when there was speech.
 */
export function createCutter() {
  const levels = [];
  let frames = [];
  let quiet = QUIET_FLOOR;
  let pause = 0;
  /** Frames of speech so far, how many of them run up to now, and where the last phrase ended. */
  let spoken = 0;
  let running = 0;
  let lastSpoken = 0;

  /** Ends the piece after `count` of its frames; the rest opens the next one. */
  function cut(count) {
    const piece = frames.slice(0, count);
    const from = levels.length - frames.length;
    frames = frames.slice(count);
    pause = 0;
    return levels.slice(from, from + count).filter((level) => level > quiet).length < MIN_SPEECH ? null : joined(piece);
  }

  return {
    push(frame) {
      const level = levelOf(frame);
      levels.push(level);
      frames.push(frame);
      if (levels.length % MEASURE_EVERY === 0) quiet = quietLevel(levels);
      pause = level <= quiet ? pause + 1 : 0;
      running = level > quiet ? running + 1 : 0;
      if (running > 0) spoken++;
      if (running >= MIN_VOICE) lastSpoken = levels.length;
      if (frames.length >= MIN_PIECE && pause >= PAUSE) return cut(frames.length - Math.floor(pause / 2));
      if (frames.length < MAX_PIECE) return null;
      const tail = levels.slice(-LOOK_BACK);
      return cut(frames.length - LOOK_BACK + tail.indexOf(Math.min(...tail)));
    },
    finish() {
      if (levels.length > 0) quiet = quietLevel(levels);
      return { piece: cut(frames.length), spans: speechSpans(levels, quiet) };
    },
    /** The last frame's level, for the meter. */
    level: () => levels[levels.length - 1] ?? 0,
    seconds: () => levels.length / SECOND,
    /** How long it has been quiet since the person last spoke; 0 until they have said something. */
    quietFor: () => (spoken < MIN_SPEECH ? 0 : (levels.length - lastSpoken) / SECOND),
  };
}
