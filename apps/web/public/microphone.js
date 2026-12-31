/** Turns the microphone into 16 kHz, 16-bit sound, in pieces of a tenth of a second. */
const RATE = 16000;
const PIECE = RATE / 10;

class Microphone extends AudioWorkletProcessor {
  constructor() {
    super();
    this.step = sampleRate / RATE;
    this.sum = 0;
    this.taken = 0;
    this.piece = new Int16Array(PIECE);
    this.filled = 0;
    this.energy = 0;
  }

  process([input]) {
    for (const sample of input[0] ?? []) {
      // The average of the samples that become one, so that high tones do not turn into noise.
      this.sum += sample;
      this.taken += 1;
      this.over = (this.over ?? 0) + 1;
      if (this.over < this.step) continue;
      this.over -= this.step;
      const value = Math.max(-1, Math.min(1, this.sum / this.taken));
      this.sum = this.taken = 0;
      this.piece[this.filled++] = value * 32767;
      this.energy += value * value;
      if (this.filled < PIECE) continue;
      this.port.postMessage({ sound: this.piece.buffer, level: Math.sqrt(this.energy / PIECE) }, [this.piece.buffer]);
      this.piece = new Int16Array(PIECE);
      this.filled = 0;
      this.energy = 0;
    }
    return true;
  }
}

registerProcessor('microphone', Microphone);
