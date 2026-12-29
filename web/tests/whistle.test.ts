import { expect, test } from "vitest";
import { WhistleListener } from "../src/whistle";
import { chunks, fan, mix, mixer, RATE, sizzle, splash, talk, vessel, whistle } from "./noises";

function times(sound: (t: number) => number, seconds: number, rate = RATE): number[] {
  const listener = new WhistleListener(rate);
  const heard: number[] = [];
  for (const [chunk, time] of chunks(sound, seconds, rate)) if (listener.heard(chunk)) heard.push(time);
  return heard;
}

test.each([1800, 3000, 4500])("hears a whistle at %i Hz within two seconds", (pitch) => {
  const heard = times(mix([0.2, whistle(3, 7, pitch)], [0.03, fan()]), 10);

  expect(heard).toHaveLength(1);
  expect(heard[0]).toBeGreaterThan(3.5);
  expect(heard[0]).toBeLessThan(5);
});

test("hears each whistle once", () => {
  const sound = mix([0.2, whistle(3, 7)], [0.2, whistle(40, 43)], [0.2, whistle(75, 80)], [0.03, fan()]);

  expect(times(sound, 85)).toHaveLength(3);
});

test("hears a whistle over talking", () => {
  expect(times(mix([0.25, whistle(5, 9)], [0.08, talk()]), 12)).toHaveLength(1);
});

test("hears a whistle over food frying", () => {
  expect(times(mix([0.3, whistle(5, 9)], [0.03, sizzle(-30)]), 12)).toHaveLength(1);
});

test("hears a whistle over loud frying", () => {
  expect(times(mix([0.3, whistle(5, 9)], [0.09, sizzle(-30)]), 12)).toHaveLength(1);
});

test("hears a low whistle", () => {
  expect(times(mix([0.2, whistle(3, 7, 1500)], [0.03, fan()]), 10)).toHaveLength(1);
});

test("hears a whistle after the cooker has hissed for a while", () => {
  const heard = times(mix([0.3, whistle(12, 16)], [0.12, sizzle(-15)], [0.03, fan()]), 18);

  expect(heard).toHaveLength(1);
  expect(heard[0]).toBeGreaterThan(12);
});

test("works at the other common microphone rate", () => {
  expect(times(mix([0.2, whistle(3, 7)], [0.03, fan()]), 10, 44100)).toHaveLength(1);
});

test.each([
  ["silence", () => 0],
  ["a fan", mix([0.3, fan()])],
  ["talking close to the phone", mix([0.4, talk()])],
  ["steel vessels", mix([0.5, vessel(3)], [0.5, vessel(5)], [0.03, fan()])],
  ["a mixer", mix([0.4, mixer(3, 15)], [0.03, fan()])],
  ["oil that slowly starts to sizzle", mix([0.1, sizzle(2)], [0.01, fan()])],
  ["food dropped into hot oil", mix([0.4, splash(3, 0.8)], [0.02, fan()])],
  ["a very short spurt of steam", mix([0.3, whistle(3, 3.6)], [0.03, fan()])],
])("ignores %s", (_, sound) => {
  expect(times(sound, 25)).toEqual([]);
});

test("a long steady hiss, such as a tap, counts once at most", () => {
  expect(times(mix([0.2, whistle(3, 60)], [0.03, fan()]), 62).length).toBeLessThanOrEqual(1);
});
