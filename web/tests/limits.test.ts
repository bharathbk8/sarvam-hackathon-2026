import { beforeEach, expect, test } from "vitest";
import { Diary } from "../src/diary";

let saved: Map<string, string>;
let now: Date;
let diary: Diary;

beforeEach(() => {
  saved = new Map();
  now = new Date(2026, 11, 28, 9);
  const store = {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => void saved.set(key, value),
  };
  diary = new Diary(store, () => now);
});

test("the first week allows 15 minutes a day, later weeks 25", () => {
  expect(diary.minutesLeft()).toBe(15);
  diary.record("cooking", 6, 6, []);
  now = new Date(2027, 0, 4, 9);
  expect(diary.minutesLeft()).toBe(25);
});

const movedDays = () => diary.week().map((day) => day.moved);

test("the week shows the days she moved, with today last", () => {
  expect(movedDays()).toEqual([false, false, false, false, false, false, false]);
  diary.record("cooking", 6, 6, []);
  diary.record("steps", 1, 5, []);
  now = new Date(2026, 11, 30, 9);
  diary.record("free", 2, 6, []);

  expect(movedDays()).toEqual([false, false, false, false, true, false, true]);
  expect(diary.week().map((day) => day.weekday)).toEqual([4, 5, 6, 0, 1, 2, 3]);
});

test("a day leaves the week after seven days, across a new year", () => {
  diary.record("cooking", 6, 6, []);
  now = new Date(2027, 0, 3, 9);
  expect(movedDays()[0]).toBe(true);
  now = new Date(2027, 0, 4, 9);
  expect(movedDays()).not.toContain(true);
});

test("a session with no finished set draws nothing, and an older diary still opens", () => {
  diary.record("cooking", 0, 6, []);
  expect(movedDays()).not.toContain(true);
  saved.set("coach-diary", JSON.stringify({ firstDay: "2026-12-27", day: "2026-12-28", minutes: 5, moves: [], days: "x" }));
  expect(movedDays()).not.toContain(true);
  diary.record("cooking", 6, 6, []);
  expect(movedDays()[6]).toBe(true);
});

test("the seventh day still counts as the first week", () => {
  diary.record("cooking", 6, 6, []);
  now = new Date(2027, 0, 3, 23);
  expect(diary.minutesLeft()).toBe(15);
});

test("a full strength session and a full steps session fit in one day", () => {
  diary.record("cooking", 6, 6, []);
  expect(diary.minutesLeft()).toBe(10);
  diary.record("steps", 6, 6, []);
  expect(diary.minutesLeft()).toBe(0);
});

test("a session stopped halfway counts for half", () => {
  diary.record("cooking", 3, 6, []);
  expect(diary.minutesLeft()).toBe(12.5);
});

test("a new day starts from zero", () => {
  diary.record("steps", 6, 6, []);
  now = new Date(2026, 11, 29, 0, 1);
  expect(diary.minutesLeft()).toBe(15);
});

test("remembers the last moves for next time", () => {
  diary.record("cooking", 2, 6, ["heel_drops", "wall_push_ups"]);
  expect(diary.lastMoves()).toEqual(["heel_drops", "wall_push_ups"]);
});

test("damaged or blocked storage does not break the page", () => {
  saved.set("coach-diary", "not json");
  expect(diary.minutesLeft()).toBe(15);
  const blocked = {
    getItem: () => {
      throw new Error("blocked");
    },
    setItem: () => {
      throw new Error("blocked");
    },
  };
  const other = new Diary(blocked, () => now);
  other.record("cooking", 6, 6, []);
  expect(other.minutesLeft()).toBe(10);
});

const blockedStore = {
  getItem: (): string | null => {
    throw new Error("blocked");
  },
  setItem: () => {
    throw new Error("blocked");
  },
};
const again = () =>
  new Diary({ getItem: (key) => saved.get(key) ?? null, setItem: (key, value) => void saved.set(key, value) }, () => now);

test("the cooker is listened for only when she switches it on, and the choice is remembered", () => {
  expect(diary.cookerOn).toBe(false);
  diary.cookerOn = true;
  expect(diary.cookerOn).toBe(true);
  expect(again().cookerOn).toBe(true);
  again().cookerOn = false;
  expect(again().cookerOn).toBe(false);
});

test("a damaged choice reads as off", () => {
  saved.set("coach-cooker", "maybe");
  expect(diary.cookerOn).toBe(false);
});

test("with storage blocked the switch still works, starting from off", () => {
  const other = new Diary(blockedStore, () => now);
  expect(other.cookerOn).toBe(false);
  other.cookerOn = true;
  expect(other.cookerOn).toBe(true);
});

test("using the switch does not start the first week or use up minutes", () => {
  diary.cookerOn = false;
  now = new Date(2027, 0, 8, 9);
  expect(again().minutesLeft()).toBe(15);
});

test.each(["finished", "tired", "stopped"] as const)("today's minutes are shown after a %s session", (end) => {
  diary.record("cooking", 6, 6, []);
  diary.record("steps", 6, 6, []);
  expect(diary.minutesToShow(end)).toBe(15);
});

test.each(["pain", "dizzy", "unclear", "limit", undefined] as const)("no minutes are shown after %s", (end) => {
  diary.record("cooking", 6, 6, []);
  expect(diary.minutesToShow(end)).toBe(0);
});

test("less than a minute is not shown, and part minutes are rounded down", () => {
  diary.record("cooking", 1, 6, []);
  expect(diary.minutesToShow("stopped")).toBe(0);
  diary.record("cooking", 2, 6, []);
  expect(diary.minutesToShow("stopped")).toBe(2);
});

test("six sixths of a session count as the whole of it", () => {
  for (let set = 0; set < 6; set++) diary.record("cooking", 1, 6, []);
  expect(diary.minutesToShow("finished")).toBe(5);
});

test("yesterday's minutes are not shown", () => {
  diary.record("cooking", 6, 6, []);
  now = new Date(2026, 11, 29, 9);
  expect(diary.minutesToShow("stopped")).toBe(0);
});
