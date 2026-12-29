// Small sound helpers with no browser parts, so they can be tested.

const RATE = 16000;
const LOUD = 0.015; // softer than this is not a voice
const VOICE_SECONDS = 0.2;

/** Turns microphone samples into a 16 kHz mono WAV, the format Sarvam prefers. */
export function toWav(chunks: Float32Array[], inputRate: number): Blob {
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const input = new Float32Array(total);
  let at = 0;
  for (const chunk of chunks) {
    input.set(chunk, at);
    at += chunk.length;
  }

  const ratio = inputRate / RATE;
  const count = Math.floor(total / ratio);
  const view = new DataView(new ArrayBuffer(44 + count * 2));
  const text = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i));
  };
  text(0, "RIFF");
  view.setUint32(4, 36 + count * 2, true);
  text(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, RATE, true);
  view.setUint32(28, RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, count * 2, true);

  for (let i = 0; i < count; i++) {
    const from = Math.floor(i * ratio);
    const to = Math.max(from + 1, Math.min(total, Math.floor((i + 1) * ratio)));
    let sum = 0;
    for (let j = from; j < to; j++) sum += input[j];
    const sample = Math.max(-1, Math.min(1, sum / (to - from)));
    view.setInt16(44 + i * 2, Math.trunc(sample * 32767), true);
  }
  return new Blob([view.buffer as ArrayBuffer], { type: "audio/wav" });
}

export function loudness(chunk: Float32Array): number {
  let sum = 0;
  for (const sample of chunk) sum += sample * sample;
  return Math.sqrt(sum / chunk.length);
}

/** False for a recording that is empty, silent or only a click. */
export function hasVoice(chunks: Float32Array[], rate: number): boolean {
  let loud = 0;
  for (const chunk of chunks) if (loudness(chunk) > LOUD) loud += chunk.length;
  return loud >= rate * VOICE_SECONDS;
}

/** Notices when she has finished talking, against the background noise. */
export class Ending {
  private passed = 0;
  private talked = 0;
  private quiet = 0;
  private background = Infinity;

  constructor(private longest: number) {}

  over(level: number, seconds: number): boolean {
    this.passed += seconds;
    this.background = Math.min(this.background, level);
    if (level > Math.max(LOUD, this.background * 2.5)) {
      this.talked += seconds;
      this.quiet = 0;
    } else {
      this.quiet += seconds;
    }
    return this.passed >= this.longest || (this.talked >= 0.2 && this.quiet >= 1);
  }
}
