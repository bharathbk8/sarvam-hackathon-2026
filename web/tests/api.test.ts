import { afterEach, expect, test, vi } from "vitest";
import { getPlan, sendAnswer } from "../src/api";

afterEach(() => vi.unstubAllGlobals());

const total = (sets: { seconds: number }[]) => sets.reduce((sum, set) => sum + set.seconds, 0);

test("without the internet she still gets a safe session", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("offline"))));

  const strength = await getPlan("cooking", "sore_knee", "", ["wall_push_ups"]);
  expect(strength.map((set) => set.move)).not.toContain("small_knee_bends");
  expect(strength[0].move).toBe("heel_drops");
  expect(strength).toHaveLength(6);

  const steps = await getPlan("steps", "sore_knee", "", []);
  expect(total(steps)).toBe(600);
  expect(steps.at(-1)!.move).toBe("slow_steps");
  expect(steps.map((set) => set.move)).not.toContain("side_steps");
});

test("a move the page does not know is never used", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ sets: [{ move: "jumping", seconds: 30 }] })));

  const sets = await getPlan("cooking", null, "", []);
  expect(sets.map((set) => set.move)).not.toContain("jumping");
});

test("a server problem means buttons only", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 503 })));

  expect(await sendAnswer(new Blob(), "set_end", new AbortController().signal)).toBeNull();
});
