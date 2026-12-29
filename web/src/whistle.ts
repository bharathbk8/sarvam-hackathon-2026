// Notices a pressure cooker's whistle. It runs on the phone, and the sound is
// neither saved nor sent anywhere.
//
// A whistle is a high sound that starts suddenly and stays on. So we look only
// at what was added since a moment ago, which cancels out a fan or a sizzling
// pan. Talking has high sounds too, but only in short bursts.

const FRAME_SECONDS = 0.05;
const HIGH_FROM = 1200; // Hz
const LOW_CUT = 120; // Hz, removes rumble
const HIGH_SHARE = 0.4; // of the added sound
const LOUDER_BY = 7; // dB above a moment ago
const QUIETEST = -50; // dB, softer sounds are ignored
const MOMENT_AGO = 30; // frames, 1.5 seconds
const MEMORY = 80; // frames, 4 seconds
const WINDOW = 24; // frames, 1.2 seconds
const NEEDED = 22; // of those frames
const FADES_BY = 3; // dB from the start to the end of the window, a whistle holds steady
const QUIET_AGAIN = 60; // frames, 3 seconds before the next whistle can count

/** Lets through only what is above a pitch. Two are used in a row to make it steeper. */
class HighPass {
  private x1 = 0;
  private x2 = 0;
  private y1 = 0;
  private y2 = 0;
  private b0: number;
  private a1: number;
  private a2: number;

  constructor(pitch: number, rate: number) {
    const w = (2 * Math.PI * pitch) / rate;
    const alpha = Math.sin(w) / Math.SQRT2;
    const a0 = 1 + alpha;
    this.b0 = (1 + Math.cos(w)) / 2 / a0;
    this.a1 = (-2 * Math.cos(w)) / a0;
    this.a2 = (1 - alpha) / a0;
  }

  next(x: number): number {
    const y = this.b0 * (x - 2 * this.x1 + this.x2) - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1;
    this.x1 = x;
    this.y2 = this.y1;
    this.y1 = y;
    return y;
  }
}

const decibels = (energy: number) => 10 * Math.log10(energy + 1e-10);

export class WhistleListener {
  private rumble: HighPass;
  private high: [HighPass, HighPass];
  private frameSize: number;
  private samples = 0;
  private allEnergy = 0;
  private highEnergy = 0;
  private before: { all: number; high: number }[] = [];
  private recent: boolean[] = [];
  private quietFrames = QUIET_AGAIN;

  constructor(rate: number) {
    this.frameSize = Math.round(rate * FRAME_SECONDS);
    this.rumble = new HighPass(LOW_CUT, rate);
    this.high = [new HighPass(HIGH_FROM, rate), new HighPass(HIGH_FROM, rate)];
  }

  /** Takes the next piece of sound. True at the moment a new whistle is certain. */
  heard(chunk: Float32Array): boolean {
    let whistled = false;
    for (const sample of chunk) {
      const all = this.rumble.next(sample);
      const high = this.high[1].next(this.high[0].next(all));
      this.allEnergy += all * all;
      this.highEnergy += high * high;
      if (++this.samples === this.frameSize) whistled = this.frame() || whistled;
    }
    return whistled;
  }

  private frame(): boolean {
    const now = { all: this.allEnergy / this.samples, high: this.highEnergy / this.samples };
    this.samples = this.allEnergy = this.highEnergy = 0;
    const like = this.isLikeWhistle(now);
    this.before.push(now);
    if (this.before.length > MEMORY) this.before.shift();

    this.recent.push(like);
    if (this.recent.length > WINDOW) this.recent.shift();
    const ready = this.quietFrames >= QUIET_AGAIN;
    this.quietFrames = like ? (ready ? QUIET_AGAIN : 0) : Math.min(QUIET_AGAIN, this.quietFrames + 1);
    if (!ready || this.recent.filter(Boolean).length < NEEDED || this.isFading()) return false;
    this.recent = [];
    this.quietFrames = 0;
    return true;
  }

  /** Food dropped in hot oil is loudest at once and then dies away. */
  private isFading(): boolean {
    const third = WINDOW / 3;
    const window = this.before.slice(-WINDOW);
    const total = (frames: { high: number }[]) => frames.reduce((sum, f) => sum + f.high, 0);
    return decibels(total(window.slice(0, third))) - decibels(total(window.slice(-third))) > FADES_BY;
  }

  private isLikeWhistle(now: { all: number; high: number }): boolean {
    const count = this.before.length - MOMENT_AGO;
    if (count < 1) return false;
    let all = 0;
    let high = 0;
    for (let i = 0; i < count; i++) {
      all += this.before[i].all / count;
      high += this.before[i].high / count;
    }
    const added = Math.max(now.all - all, now.high - high);
    return (
      decibels(now.high) >= Math.max(QUIETEST, decibels(high) + LOUDER_BY) && (now.high - high) / added >= HIGH_SHARE
    );
  }
}
