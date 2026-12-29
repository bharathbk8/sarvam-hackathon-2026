import { expect, test, vi } from "vitest";
import { Coach, type Tools } from "../src/coach";

function setup(overrides: Partial<Tools> = {}) {
  const spoken: string[] = [];
  const tools: Tools = {
    say: vi.fn(async (line: string) => void spoken.push(line)),
    move: vi.fn(async () => {}),
    wait: vi.fn(() => new Promise<void>(() => {})),
    listen: vi.fn(() => new Promise<never>(() => {})),
    plan: vi.fn(async () => [{ move: "heel_drops", seconds: 30 }]),
    minutesLeft: () => 15,
    finished: vi.fn(),
    ...overrides,
  };
  const coach = new Coach(tools, () => {});
  return { coach, tools, spoken };
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

test("runs a short session from the first tap to the end", async () => {
  const { coach, tools, spoken } = setup({ listen: vi.fn(async () => ({ meaning: "fine" as const, text: "" })) });
  coach.send({ type: "choose", kind: "cooking" });
  await settle();

  expect(spoken).toEqual(["family_hello", "ask_hurts", "lets_go", "move_heel_drops", "end_finished", "family_well_done"]);
  expect(coach.state.end).toBe("finished");
  expect(tools.finished).toHaveBeenCalledTimes(1);
});

test("stopping cancels the sound, so nothing old is said afterwards", async () => {
  let finishSpeaking = () => {};
  let signal: AbortSignal | undefined;
  const { coach, tools } = setup({
    say: vi.fn((line: string, given: AbortSignal) => {
      if (line !== "family_hello") return Promise.resolve();
      signal = given;
      return new Promise<void>((resolve) => (finishSpeaking = resolve));
    }),
  });
  coach.send({ type: "choose", kind: "cooking" });
  coach.send({ type: "stop" });
  finishSpeaking();
  await settle();

  expect(signal?.aborted).toBe(true);
  expect(tools.listen).not.toHaveBeenCalled();
});

test("a late answer from an old question is ignored", async () => {
  let reply = (_: { meaning: "fine"; text: string }) => {};
  const { coach } = setup({ listen: vi.fn(() => new Promise<{ meaning: "fine"; text: string }>((r) => (reply = r))) });
  coach.send({ type: "choose", kind: "cooking" });
  await settle();
  coach.send({ type: "whistle" });
  reply({ meaning: "fine", text: "" });
  await settle();

  expect(coach.state.screen).toBe("paused");
});

test("when listening fails, the buttons stay and nothing moves on", async () => {
  const { coach } = setup({ listen: vi.fn(async () => null) });
  coach.send({ type: "choose", kind: "cooking" });
  await settle();

  expect(coach.state.question).toBe("hurts");
  expect(coach.voiceWorks).toBe(false);
});

test("a sound that fails to play does not freeze the session", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const { coach, tools } = setup({ say: vi.fn(async () => Promise.reject(new Error("no sound"))) });
  coach.send({ type: "choose", kind: "cooking" });
  await settle();

  expect(tools.listen).toHaveBeenCalled();
});

test("the session is recorded once, however it ends", async () => {
  const { coach, tools } = setup();
  coach.send({ type: "choose", kind: "cooking" });
  coach.send({ type: "stop" });
  coach.send({ type: "stop" });
  await settle();

  expect(tools.finished).toHaveBeenCalledTimes(1);
});

test("an error while listening leaves the buttons working", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const { coach } = setup({ listen: vi.fn(async () => Promise.reject(new Error("microphone lost"))) });
  coach.send({ type: "choose", kind: "cooking" });
  await settle();
  expect(coach.voiceWorks).toBe(false);
  expect(coach.doing.what).toBe("nothing");

  coach.send({ type: "heard", question: "hurts", meaning: "fine", text: "" });
  await settle();
  expect(coach.state.screen).not.toBe("asking");
});
