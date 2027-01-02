/*
 * The microphone (ADR 0071): 16 kHz mono frames from the browser to the page,
 * held in memory and nowhere else.
 */
import { RATE } from './practice-pieces.mjs';

/** Opens it; the browser asks the person the first time. Throws what getUserMedia throws. */
export async function openMic() {
  // What the accuracy was measured with: the browser's own echo, noise and level handling.
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  let context = null;
  const close = () => {
    for (const track of stream.getTracks()) track.stop();
    void context?.close();
    context = null;
  };
  return {
    /** Hands every frame to `onFrame`; `onLost` when the microphone goes away by itself. */
    async listen(onFrame, onLost) {
      context = new AudioContext({ sampleRate: RATE });
      await context.audioWorklet.addModule('/static/practice-mic-worklet.js');
      const node = new AudioWorkletNode(context, 'frames');
      node.port.onmessage = ({ data }) => context && onFrame(data);
      // The worklet writes silence; without the connection nothing would pull sound through it.
      context.createMediaStreamSource(stream).connect(node).connect(context.destination);
      await context.resume();
      stream.getAudioTracks()[0]?.addEventListener('ended', onLost);
    },
    close,
  };
}
