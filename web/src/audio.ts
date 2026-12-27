// The phone's speaker and microphone.

import lines from "../../shared/lines.json";
import { LANGUAGE } from "./api";
import { linked } from "./signals";
import { Ending, loudness, toWav } from "./sound";
import { WhistleListener } from "./whistle";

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

export class Phone {
  private context = new AudioContext();
  private voice = new Map<string, Promise<AudioBuffer>>();
  private microphone: MediaStream | null = null;
  private onSamples: ((chunk: Float32Array) => void) | null = null;

  constructor(private onWhistle: () => void) {}

  get hears(): boolean {
    return Boolean(this.microphone?.getAudioTracks().some((track) => track.readyState === "live"));
  }

  /** Must be called from a tap, or the browser keeps the sound off. */
  async open(): Promise<void> {
    const ready = this.context.resume();
    for (const line of Object.keys(lines)) this.load(line).catch(() => this.voice.delete(line));
    await ready;
    await this.openMicrophone();
  }

  async say(line: string, signal: AbortSignal): Promise<void> {
    if (this.context.state !== "running") await this.context.resume();
    const buffer = await this.load(line);
    if (signal.aborted) return;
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

    const chunks: Float32Array[] = [];
    const ending = new Ending(LONGEST_ANSWER);
    const finished = new AbortController();
    let part: Float32Array[] = [];
    this.onSamples = (chunk) => {
      chunks.push(chunk);
      part.push(chunk);
      const length = part.length * chunk.length;
      if (length < this.context.sampleRate / 10) return;
      const level = Math.sqrt(part.reduce((sum, piece) => sum + loudness(piece) ** 2, 0) / part.length);
      part = [];
      if (ending.over(level, length / this.context.sampleRate)) finished.abort();
    };
    await pause(LONGEST_ANSWER + 1, linked([signal, finished.signal]));
    this.onSamples = null;
    if (signal.aborted || !chunks.length) return null;
    this.tick(440, 0.12);
    return toWav(chunks, this.context.sampleRate);
  }

  private load(line: string): Promise<AudioBuffer> {
    let sound = this.voice.get(line);
    if (!sound) {
      sound = fetch(`/voice/${LANGUAGE}/${line}.mp3`)
        .then((response) => {
          if (!response.ok) throw new Error(`No recording for ${line}`);
          return response.arrayBuffer();
        })
        .then((data) => this.context.decodeAudioData(data));
      this.voice.set(line, sound);
    }
    return sound;
  }

  private async openMicrophone(): Promise<void> {
    if (this.microphone) return;
    try {
      // The phone's own clean-up can remove a whistle, so we ask for the plain sound.
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });
      await this.context.audioWorklet.addModule("/capture.js");
      const capture = new AudioWorkletNode(this.context, "capture", { numberOfOutputs: 0 });
      const whistle = new WhistleListener(this.context.sampleRate);
      capture.port.onmessage = ({ data }) => {
        this.onSamples?.(data);
        if (whistle.heard(data)) this.onWhistle();
      };
      this.context.createMediaStreamSource(stream).connect(capture);
      this.microphone = stream;
    } catch (error) {
      console.warn("No microphone, so the buttons are used instead", error);
    }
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
