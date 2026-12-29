// The phone's speaker and microphone.

import lines from "../../shared/lines.json";
import { LANGUAGE } from "./api";
import { FAMILY_LINES, type FamilyLine } from "./engine";
import { Family, isFamilyLine } from "./family";
import { linked } from "./signals";
import { Ending, hasVoice, loudness, toWav } from "./sound";
import { WhistleListener } from "./whistle";

export const MESSAGE_SECONDS = 10;
const LONGEST_ANSWER = 6;
const REP_SECONDS = 3;
const STEP_TEMPO: Record<string, number> = { easy_steps: 0.66, side_steps: 0.9, slow_steps: 1 };

export function pause(seconds: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const timer = setTimeout(done, seconds * 1000);
    function done() {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    }
    signal.addEventListener("abort", done);
  });
}

export async function playMessage(line: FamilyLine, signal: AbortSignal): Promise<void> {
  const player = new Phone();
  try {
    await player.say(line, signal);
  } finally {
    player.close();
  }
}

export class Phone {
  private context = new AudioContext();
  private voice = new Map<string, Promise<AudioBuffer | null>>();
  private microphone: MediaStream | null = null;
  private onSamples: ((chunk: Float32Array) => void) | null = null;
  private closed = false;

  /** Without `onWhistle` the phone does not listen for the cooker, as when recording a family message. */
  constructor(
    private onWhistle?: () => void,
    private family = new Family(),
  ) {}

  get hears(): boolean {
    return Boolean(this.microphone?.getAudioTracks().some((track) => track.readyState === "live"));
  }

  /** Must be called from a tap, or the browser keeps the sound off. */
  async open(): Promise<void> {
    const ready = this.context.resume();
    for (const line of [...Object.keys(lines), ...FAMILY_LINES]) {
      this.load(line).catch(() => this.voice.delete(line));
    }
    await ready;
    await this.openMicrophone();
  }

  async say(line: string, signal: AbortSignal): Promise<void> {
    if (this.context.state !== "running") await this.context.resume();
    const buffer = await this.load(line);
    if (!buffer || signal.aborted) return;
    const source = this.context.createBufferSource();
    source.buffer = buffer;
    source.connect(this.context.destination);
    source.start();
    await pause(buffer.duration, signal);
    if (signal.aborted) source.stop();
  }

  async move(move: string, seconds: number, signal: AbortSignal): Promise<void> {
    const ends = Date.now() + seconds * 1000;
    const left = () => (ends - Date.now()) / 1000;
    const tempo = STEP_TEMPO[move];
    let halfwaySaid = false;
    for (let beat = 1; left() > 0.05 && !signal.aborted; beat++) {
      if (tempo) {
        this.tick(beat % 2 ? 330 : 262);
        if (!halfwaySaid && seconds > 60 && left() < seconds / 2) {
          halfwaySaid = true;
          void this.say("halfway", signal).catch(() => {});
        }
      } else {
        void this.say(`count_${((beat - 1) % 10) + 1}`, signal).catch(() => {});
      }
      await pause(Math.min(tempo ?? REP_SECONDS, left()), signal);
    }
  }

  /** Records one answer. Gives null when there is no microphone. */
  async record(signal: AbortSignal): Promise<Blob | null> {
    if (!this.hears) return null;
    this.tick(660, 0.18);
    await pause(0.25, signal);
    if (signal.aborted) return null;

    const ending = new Ending(LONGEST_ANSWER);
    const finished = new AbortController();
    let part: Float32Array[] = [];
    const chunks = await this.capture(LONGEST_ANSWER + 1, linked([signal, finished.signal]), (chunk) => {
      part.push(chunk);
      const length = part.length * chunk.length;
      if (length < this.context.sampleRate / 10) return;
      const level = Math.sqrt(part.reduce((sum, piece) => sum + loudness(piece) ** 2, 0) / part.length);
      part = [];
      if (ending.over(level, length / this.context.sampleRate)) finished.abort();
    });
    if (signal.aborted || !chunks.length) return null;
    this.tick(440, 0.12);
    return toWav(chunks, this.context.sampleRate);
  }

  /**
   * Records a family message until `done` aborts or the time is up. `left` throws it away
   * and turns the microphone off at once, even while the phone is still asking to use it.
   */
  async recordMessage(
    done: AbortSignal,
    left: AbortSignal,
    started: () => void,
  ): Promise<Blob | "refused" | "silent" | null> {
    const stop = linked([done, left]);
    const close = () => this.close();
    left.addEventListener("abort", close, { once: true });
    try {
      if (stop.aborted) return null;
      await this.context.resume();
      await this.openMicrophone();
      if (stop.aborted) return null;
      if (!this.hears) return "refused";
      this.tick(660, 0.18);
      await pause(0.25, stop);
      if (stop.aborted) return null;
      started();
      const chunks = await this.capture(MESSAGE_SECONDS, stop);
      if (left.aborted) return null;
      const rate = this.context.sampleRate;
      return hasVoice(chunks, rate) ? toWav(chunks, rate) : "silent";
    } finally {
      left.removeEventListener("abort", close);
      this.close();
    }
  }

  /** Turns the microphone and the speaker off for good. */
  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.closeMicrophone();
    void this.context.close();
  }

  /** Collects the microphone's sound until the time is up or `signal` aborts. */
  private async capture(
    seconds: number,
    signal: AbortSignal,
    each?: (chunk: Float32Array) => void,
  ): Promise<Float32Array[]> {
    const chunks: Float32Array[] = [];
    this.onSamples = (chunk) => {
      chunks.push(chunk);
      each?.(chunk);
    };
    await pause(seconds, signal);
    this.onSamples = null;
    return chunks;
  }

  private load(line: string): Promise<AudioBuffer | null> {
    let sound = this.voice.get(line);
    if (!sound) {
      sound = this.file(line).then((data) => data && this.context.decodeAudioData(data));
      this.voice.set(line, sound);
    }
    return sound;
  }

  /** Null for a family message that was never recorded. */
  private async file(line: string): Promise<ArrayBuffer | null> {
    if (isFamilyLine(line)) return (await this.family.read(line))?.arrayBuffer() ?? null;
    const response = await fetch(`/voice/${LANGUAGE}/${line}.mp3`);
    if (!response.ok) throw new Error(`No recording for ${line}`);
    return response.arrayBuffer();
  }

  private async openMicrophone(): Promise<void> {
    if (this.microphone) return;
    try {
      // The phone's own clean-up can remove a whistle, so for that we ask for the plain sound.
      // A family message is for her ears, so there the clean-up helps.
      const clean = !this.onWhistle;
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: clean, noiseSuppression: clean, autoGainControl: clean },
      });
      this.microphone = stream;
      // The screen may have been left while the phone was asking.
      if (this.closed) return this.closeMicrophone();
      await this.context.audioWorklet.addModule("/capture.js");
      const capture = new AudioWorkletNode(this.context, "capture", { numberOfOutputs: 0 });
      const whistle = this.onWhistle && new WhistleListener(this.context.sampleRate);
      capture.port.onmessage = ({ data }) => {
        this.onSamples?.(data);
        if (whistle?.heard(data)) this.onWhistle!();
      };
      this.context.createMediaStreamSource(stream).connect(capture);
    } catch (error) {
      this.closeMicrophone();
      console.warn("No microphone, so the buttons are used instead", error);
    }
  }

  private closeMicrophone(): void {
    this.microphone?.getTracks().forEach((track) => track.stop());
    this.microphone = null;
  }

  private tick(pitch: number, length = 0.07): void {
    const now = this.context.currentTime;
    const tone = this.context.createOscillator();
    const volume = this.context.createGain();
    tone.frequency.value = pitch;
    volume.gain.setValueAtTime(0.25, now);
    volume.gain.exponentialRampToValueAtTime(0.001, now + length);
    tone.connect(volume).connect(this.context.destination);
    tone.start(now);
    tone.stop(now + length);
  }
}
