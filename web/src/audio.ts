// The phone's speaker and microphone.

import lines from "../../shared/lines.json";
import { LANGUAGE } from "./api";
import { FAMILY_LINES, type FamilyLine } from "./engine";
import { Family, isFamilyLine } from "./family";
import { linked } from "./signals";
import { Ending, hasVoice, loudness, toWav } from "./sound";
import { WhistleListener } from "./whistle";

export const MESSAGE_SECONDS = 10;
const LOAD_PATIENCE = 3; // seconds a line waits for its sound
const FETCH_LIMIT = 30_000; // ms before a download is dropped
const RESUME_PATIENCE = 0.5;
const PLAYED_PATIENCE = 1.5;
const TAIL_SECONDS = 0.3;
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

export async function playMessage(line: FamilyLine, signal: AbortSignal, family?: Family): Promise<void> {
  const player = new Phone(undefined, family);
  try {
    const played = await player.say(line, signal);
    if (!played && !signal.aborted) throw new Error("The message could not be read");
    await player.finished(signal);
  } finally {
    player.close();
  }
}

/** With no microphone in use, an iPhone on silent mutes us unless we ask for playback. */
function audioSession(type: "playback" | "auto"): void {
  const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
  if (session) session.type = type;
}

/** True if a session, hearing this through the speaker, would take it for the cooker. */
function setsOffWhistle(chunks: Float32Array[], rate: number): boolean {
  const listener = new WhistleListener(rate);
  // A session has listened to the room before a message plays, so this does too.
  listener.heard(new Float32Array(rate * 2));
  return chunks.some((chunk) => listener.heard(chunk));
}

export class Phone {
  private context = new AudioContext();
  private voice = new Map<string, Promise<AudioBuffer | null>>();
  private microphone: MediaStream | null = null;
  private capturing: AudioWorkletNode | null = null;
  private asking: Promise<void> | null = null;
  private hadMicrophone = false;
  private played: Promise<void> = Promise.resolve();
  private onSamples: ((chunk: Float32Array) => void) | null = null;
  private closed = false;
  private whistle: WhistleListener | null = null;
  private forCooker = true;

  /** Without `onWhistle` the phone does not listen for the cooker, as when recording a family message. */
  constructor(
    private onWhistle?: () => void,
    private family = new Family(),
  ) {}

  /** Switched off, no sound is checked for a whistle. The microphone still hears her answers. */
  set listensForCooker(on: boolean) {
    // It starts afresh, so nothing heard before the change can count.
    if (on !== this.forCooker) this.whistle = null;
    this.forCooker = on;
  }

  get hears(): boolean {
    return Boolean(this.microphone?.getAudioTracks().some((track) => track.readyState === "live"));
  }

  /** Must be called from a tap, or the browser keeps the sound off. */
  async open(): Promise<void> {
    const ready = this.resume();
    // A line that fails to load now is tried again, and reported, when it is said.
    for (const line of [...Object.keys(lines), ...FAMILY_LINES]) this.load(line).catch(() => {});
    await ready;
    await this.openMicrophone();
  }

  /** For when the page is seen again: the sound may have stopped and the microphone been lost. */
  async wake(): Promise<void> {
    if (this.closed) return;
    await this.resume();
    if (this.closed || this.hears || !this.hadMicrophone) return;
    this.closeMicrophone();
    await this.openMicrophone();
  }

  /** False when there was no sound for the line. */
  async say(line: string, signal: AbortSignal): Promise<boolean> {
    // Changing the type while the phone is asking for the microphone could lose it.
    if (!this.hears && !this.asking) audioSession("playback");
    await this.resume(signal);
    const buffer = await this.inTime(line, signal);
    if (!buffer || signal.aborted) return false;
    // Sound started now would play late, on top of something else. The caption still gets its time.
    if (!this.running) {
      await pause(buffer.duration, signal);
      return true;
    }
    const source = this.context.createBufferSource();
    source.buffer = buffer;
    source.connect(this.context.destination);
    this.played = new Promise((resolve) => (source.onended = () => resolve()));
    source.start();
    await pause(buffer.duration, signal);
    if (signal.aborted) source.stop();
    return true;
  }

  /** Waits for the last line to leave the speaker, so that its last word is not cut off. */
  async finished(signal: AbortSignal): Promise<void> {
    await Promise.race([this.played, pause(PLAYED_PATIENCE, signal)]);
    await pause(TAIL_SECONDS, signal);
  }

  async move(move: string, seconds: number, signal: AbortSignal): Promise<void> {
    const ends = Date.now() + seconds * 1000;
    const left = () => (ends - Date.now()) / 1000;
    const tempo = STEP_TEMPO[move];
    let halfwaySaid = false;
    for (let beat = 1; left() > 0.05 && !signal.aborted; beat++) {
      if (tempo) {
        this.tick(beat % 2 ? 330 : 262);
        if (!halfwaySaid && seconds > 60 && left() < seconds / 2 && this.running) {
          halfwaySaid = true;
          void this.say("halfway", signal).catch(() => {});
        }
      } else if (this.running) {
        void this.say(`count_${((beat - 1) % 10) + 1}`, signal).catch(() => {});
      }
      // A count that cannot be heard now is skipped, not saved up.
      if (!this.running) void this.resume(signal);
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
   * `getReady` runs once the microphone is allowed, before anything is recorded.
   */
  async recordMessage(
    done: AbortSignal,
    left: AbortSignal,
    started: () => void,
    getReady: () => Promise<void> = async () => {},
  ): Promise<Blob | "refused" | "silent" | "whistle" | null> {
    const stop = linked([done, left]);
    const close = () => this.close();
    left.addEventListener("abort", close, { once: true });
    try {
      if (stop.aborted) return null;
      await this.context.resume();
      await this.openMicrophone();
      if (stop.aborted) return null;
      if (!this.hears) return "refused";
      await getReady();
      if (stop.aborted) return null;
      this.tick(660, 0.18);
      await pause(0.25, stop);
      if (stop.aborted) return null;
      started();
      const chunks = await this.capture(MESSAGE_SECONDS, stop);
      if (left.aborted) return null;
      const rate = this.context.sampleRate;
      if (!hasVoice(chunks, rate)) return "silent";
      return setsOffWhistle(chunks, rate) ? "whistle" : toWav(chunks, rate);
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

  private get running(): boolean {
    return this.context.state === "running";
  }

  /** Starts the sound again. A phone that does not answer is not waited for. */
  private async resume(signal: AbortSignal = linked([])): Promise<void> {
    if (this.running) return;
    const resumed = this.context.resume().catch((error) => console.warn("Could not resume the sound", error));
    await Promise.race([resumed, pause(RESUME_PATIENCE, signal)]);
  }

  /** The sound for a line, or null if there is none or it does not arrive in time. */
  private async inTime(line: string, signal: AbortSignal): Promise<AudioBuffer | null> {
    const sound = this.load(line);
    const settled = new AbortController();
    const late = pause(LOAD_PATIENCE, linked([signal, settled.signal])).then(() => "late" as const);
    try {
      const first = await Promise.race([sound, late]);
      if (first !== "late") return first;
    } finally {
      settled.abort();
    }
    if (!signal.aborted && this.voice.get(line) === sound) {
      console.warn(`Gave up waiting for ${line}`);
      // A later try starts afresh. If this one still arrives, it is kept after all.
      this.voice.delete(line);
      sound.then(
        (buffer) => buffer && this.voice.set(line, sound),
        (error) => console.warn(`Could not load ${line}`, error),
      );
    }
    return null;
  }

  /** Only a sound that loaded is kept. */
  private load(line: string): Promise<AudioBuffer | null> {
    let sound = this.voice.get(line);
    if (!sound) {
      const loading = this.file(line).then((data) => data && this.context.decodeAudioData(data));
      const forget = () => {
        if (this.voice.get(line) === loading) this.voice.delete(line);
      };
      this.voice.set(line, loading);
      loading.then((buffer) => buffer || forget(), forget);
      sound = loading;
    }
    return sound;
  }

  /** Null for a family message that was never recorded. */
  private async file(line: string): Promise<ArrayBuffer | null> {
    if (isFamilyLine(line)) return (await this.family.read(line))?.arrayBuffer() ?? null;
    const response = await fetch(`/voice/${LANGUAGE}/${line}.mp3`, { signal: linked([], FETCH_LIMIT) });
    if (!response.ok) throw new Error(`No recording for ${line}`);
    return response.arrayBuffer();
  }

  private openMicrophone(): Promise<void> {
    this.asking ??= this.askForMicrophone().finally(() => (this.asking = null));
    return this.asking;
  }

  private async askForMicrophone(): Promise<void> {
    if (this.microphone || this.closed) return;
    try {
      audioSession("auto");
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
      capture.port.onmessage = ({ data }) => {
        this.onSamples?.(data);
        if (!this.onWhistle || !this.forCooker) return;
        this.whistle ??= new WhistleListener(this.context.sampleRate);
        if (this.whistle.heard(data)) this.onWhistle();
      };
      this.context.createMediaStreamSource(stream).connect(capture);
      this.capturing = capture;
      this.hadMicrophone = true;
    } catch (error) {
      this.closeMicrophone();
      console.warn("No microphone, so the buttons are used instead", error);
    }
  }

  private closeMicrophone(): void {
    if (this.capturing) this.capturing.port.onmessage = null;
    this.capturing = null;
    this.whistle = null;
    this.microphone?.getTracks().forEach((track) => track.stop());
    this.microphone = null;
  }

  private tick(pitch: number, length = 0.07): void {
    if (!this.running) return;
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
