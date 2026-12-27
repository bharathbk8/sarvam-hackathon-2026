import { existsSync } from "node:fs";
import { expect, test } from "vitest";
import lines from "../../shared/lines.json";
import moves from "../../shared/moves.json";
import { Ending, toWav } from "../src/sound";

test("a recording becomes a 16 kHz mono WAV of the same length", async () => {
  const wav = toWav([new Float32Array(48000).fill(0.5)], 48000);
  const view = new DataView(await wav.arrayBuffer());

  expect(view.getUint32(24, true)).toBe(16000);
  expect(view.getUint16(22, true)).toBe(1);
  expect(view.byteLength).toBe(44 + 16000 * 2);
  expect(view.getInt16(44 + 200, true)).toBeCloseTo(16383, -2);
});

test("loud sound is clipped, not wrapped around", async () => {
  const view = new DataView(await toWav([new Float32Array(160).fill(3)], 16000).arrayBuffer());

  expect(view.getInt16(44, true)).toBe(32767);
});

const feed = (ending: Ending, level: number, seconds: number) => {
  for (let t = 0; t < seconds; t += 0.1) if (ending.over(level, 0.1)) return t;
  return null;
};

test("listening ends soon after she stops talking", () => {
  const ending = new Ending(6);
  feed(ending, 0.01, 0.8);
  feed(ending, 0.2, 1);

  expect(feed(ending, 0.01, 5)).toBeLessThan(1.3);
});

test("a steady fan does not count as talking, so it waits the full time", () => {
  const ending = new Ending(6);

  expect(feed(ending, 0.1, 10)).toBeGreaterThan(5.5);
});

test("every line and every move has its Tamil recording", () => {
  const needed = [
    ...Object.keys(lines),
    ...Object.values(moves.sessions).flatMap((session) => session.moves.map((move) => `move_${move}`)),
  ];
  const missing = needed.filter((line) => !existsSync(`public/voice/ta-IN/${line}.mp3`));

  expect(missing).toEqual([]);
});
