import { expect, test, vi } from "vitest";
import { linked } from "../src/signals";

test("stops when any of its signals stops", () => {
  const [first, second] = [new AbortController(), new AbortController()];
  const signal = linked([first.signal, second.signal]);
  expect(signal.aborted).toBe(false);
  second.abort();
  expect(signal.aborted).toBe(true);
});

test("is already stopped when one of them was", () => {
  const stopped = new AbortController();
  stopped.abort();
  expect(linked([stopped.signal]).aborted).toBe(true);
});

test("stops by itself after the time limit", () => {
  vi.useFakeTimers();
  const signal = linked([], 1000);
  vi.advanceTimersByTime(1001);
  expect(signal.aborted).toBe(true);
  vi.useRealTimers();
});
