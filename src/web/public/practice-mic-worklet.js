/* The microphone's sound handed to the page in frames of twenty milliseconds (practice-pieces.mjs: FRAME). */
const FRAME = 320;

class Frames extends AudioWorkletProcessor {
  constructor() {
    super();
    this.frame = new Float32Array(FRAME);
    this.filled = 0;
  }

  process([input]) {
    for (const value of input[0] ?? []) {
      this.frame[this.filled++] = value;
      if (this.filled === FRAME) {
        this.port.postMessage(this.frame, [this.frame.buffer]);
        this.frame = new Float32Array(FRAME);
        this.filled = 0;
      }
    }
    return true;
  }
}

registerProcessor('frames', Frames);
