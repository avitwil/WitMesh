// Hands the microphone's samples to the page as they arrive (voice.js keeps what was said and makes a WAV of it).
class WmRec extends AudioWorkletProcessor {
  process(inputs) { const c = inputs[0] && inputs[0][0]; if (c && c.length) this.port.postMessage(c.slice(0)); return true; }
}
registerProcessor('wm-rec', WmRec);
