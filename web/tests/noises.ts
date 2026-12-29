// Made-up kitchen sounds for tests. They are stand-ins, not recordings.

export const RATE = 48000;
type Sound = (t: number) => number;

let seed = 7;
const random = () => {
  seed = (seed * 16807) % 2147483647;
  return (seed / 2147483647) * 2 - 1;
};

/** Noise around one pitch. A low `width` is close to a pure tone. */
const hiss = (pitch: number, width: number): Sound => {
  const r = Math.exp((-Math.PI * width) / RATE);
  const a1 = 2 * r * Math.cos((2 * Math.PI * pitch) / RATE);
  let y1 = 0;
  let y2 = 0;
  const gain = (1 - r) * 4;
  return () => {
    const y = gain * random() + a1 * y1 - r * r * y2;
    y2 = y1;
    y1 = y;
    return y;
  };
};
const tone = (pitch: number): Sound => (t) => Math.sin(2 * Math.PI * pitch * t);
const at = (from: number, to: number, sound: Sound): Sound => (t) => (t >= from && t < to ? sound(t) : 0);

export const mix = (...sounds: [level: number, sound: Sound][]): Sound => (t) =>
  sounds.reduce((sum, [level, sound]) => sum + level * sound(t), 0);

/** Steam rushing out, with a shrill note in it. */
export const whistle = (from: number, to: number, pitch = 3000): Sound => {
  const steam = hiss(pitch * 1.3, 2500);
  const note = tone(pitch);
  return at(from, to, (t) => Math.min(1, (t - from) / 0.2) * (steam(t) + 0.4 * note(t)));
};
export const fan = (): Sound => {
  const air = hiss(180, 250);
  return (t) => air(t) + 0.3 * tone(100)(t);
};
/** Syllables, four a second: a low voice, then a short "s". */
export const talk = (): Sound => {
  const voice = hiss(500, 500);
  const s = hiss(5000, 2500);
  return (t) => {
    const part = (t * 4) % 1;
    return part < 0.6 ? voice(t) : part < 0.85 ? 0.7 * s(t) : 0;
  };
};
export const vessel = (when: number): Sound =>
  at(when, when + 3, (t) => Math.exp(-(t - when) * 5) * (tone(2300)(t) + tone(3700)(t) + tone(5200)(t)) * 0.5);
export const mixer = (from: number, to: number): Sound => {
  const air = hiss(1000, 1500);
  return at(from, to, (t) => [1, 2, 3, 4, 5].reduce((sum, n) => sum + tone(220 * n)(t) / n, 0) * 0.5 + 0.3 * air(t));
};
export const sizzle = (from: number): Sound => {
  const oil = hiss(5000, 4000);
  return at(from, Infinity, (t) => Math.min(1, (t - from) / 20) * oil(t));
};

export function* chunks(sound: Sound, seconds: number, rate = RATE, size = 128): Generator<[Float32Array, number]> {
  for (let start = 0; start + size <= seconds * rate; start += size) {
    const chunk = new Float32Array(size);
    for (let i = 0; i < size; i++) chunk[i] = sound((start + i) / rate);
    yield [chunk, (start + size) / rate];
  }
}

/** Food dropped into hot oil: loud at once, then dying away. */
export const splash = (when: number, fade: number): Sound => {
  const oil = hiss(5000, 4000);
  return at(when, Infinity, (t) => Math.exp(-(t - when) / fade) * oil(t));
};
