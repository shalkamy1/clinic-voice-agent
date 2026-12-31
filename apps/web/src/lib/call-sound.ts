/** The microphone and the speaker of one spoken call. */

const SPOKEN_RATE = 24_000;
const CHOSEN = 'microphone';

export interface Microphone {
  id: string;
  name: string;
}

function chosenBefore(): string | undefined {
  try {
    return localStorage.getItem(CHOSEN) ?? undefined;
  } catch {
    return undefined;
  }
}

const listenTo = (deviceId?: ConstrainDOMString) =>
  navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1, deviceId },
  });

export class CallSound {
  private playing = new Set<AudioBufferSourceNode>();
  private until = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;

  private constructor(
    private context: AudioContext,
    private stream: MediaStream,
    private source: MediaStreamAudioSourceNode,
    private listener: AudioWorkletNode,
  ) {}

  /** Must begin from a press, or the browser blocks the sound. Rejects when the microphone is refused. */
  static async open(onSound: (sound: ArrayBuffer, level: number) => void): Promise<CallSound> {
    const context = new AudioContext();
    let stream: MediaStream | undefined;
    try {
      const before = chosenBefore();
      // `ideal`, so that a microphone that is no longer there does not stop the call.
      stream = await listenTo(before ? { ideal: before } : undefined);
      await context.resume();
      await context.audioWorklet.addModule('/microphone.js');
      const microphone = new AudioWorkletNode(context, 'microphone', { numberOfOutputs: 0 });
      microphone.port.onmessage = ({ data }: MessageEvent<{ sound: ArrayBuffer; level: number }>) =>
        onSound(data.sound, data.level);
      const source = context.createMediaStreamSource(stream);
      source.connect(microphone);
      return new CallSound(context, stream, source, microphone);
    } catch (error) {
      stream?.getTracks().forEach((track) => track.stop());
      await context.close();
      throw error;
    }
  }

  /** Every microphone of the computer, and which one is in use. */
  async microphones(): Promise<{ all: Microphone[]; used: string }> {
    const devices = await navigator.mediaDevices.enumerateDevices();
    // Chrome lists the default one a second time, under a name such as "Default - Microphone".
    const all = devices
      .filter(({ kind, deviceId }) => kind === 'audioinput' && !['', 'default', 'communications'].includes(deviceId))
      .map(({ deviceId, label }) => ({ id: deviceId, name: label }));
    const track = this.stream.getAudioTracks()[0];
    const used = all.find(({ id }) => id === track?.getSettings().deviceId) ?? all.find(({ name }) => track?.label.endsWith(name));
    return { all, used: used?.id ?? '' };
  }

  /** Changes the microphone in the middle of the call. The old one stays when the new one does not open. */
  async useMicrophone(id: string): Promise<void> {
    const stream = await listenTo({ exact: id });
    if (this.context.state === 'closed') return stream.getTracks().forEach((track) => track.stop());
    this.source.disconnect();
    this.stream.getTracks().forEach((track) => track.stop());
    this.stream = stream;
    this.source = this.context.createMediaStreamSource(stream);
    this.source.connect(this.listener);
    try {
      localStorage.setItem(CHOSEN, id);
    } catch {
      // It is asked for again in the next call.
    }
  }

  play(sound: ArrayBuffer): void {
    const samples = new Int16Array(sound);
    if (samples.length === 0) return;
    const buffer = this.context.createBuffer(1, samples.length, SPOKEN_RATE);
    const out = buffer.getChannelData(0);
    samples.forEach((sample, index) => (out[index] = sample / 32768));
    const source = this.context.createBufferSource();
    source.buffer = buffer;
    source.connect(this.context.destination);
    // A little room before the first piece, so that a late second piece does not leave a gap.
    const at = Math.max(this.until, this.context.currentTime + 0.08);
    source.start(at);
    this.until = at + buffer.duration;
    this.playing.add(source);
    source.onended = () => this.playing.delete(source);
  }

  /** Calls back when everything given to `play` so far has been heard. */
  whenHeard(done: () => void): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(done, Math.max(0, this.until - this.context.currentTime) * 1000);
  }

  stop(): void {
    clearTimeout(this.timer);
    this.playing.forEach((source) => source.stop());
    this.playing.clear();
    this.until = 0;
  }

  close(): void {
    this.stop();
    this.stream.getTracks().forEach((track) => track.stop());
    if (this.context.state !== 'closed') void this.context.close();
  }
}
