import { expect, test } from "vitest";
import { TAP_PAUSE, TapGuard } from "../src/taps";

test("nothing is blocked on the first screen", () => {
  const taps = new TapGuard();
  taps.show("welcome", [], 0);
  expect(taps.blocks(undefined, 1)).toBe(false);
});

test("just after a screen changes, taps do nothing, and a later tap works at once", () => {
  const taps = new TapGuard();
  taps.show("welcome", [], 0);
  taps.show("home", [], 1000);

  expect(taps.blocks(undefined, 1000)).toBe(true);
  expect(taps.blocks(undefined, 1000 + TAP_PAUSE - 1)).toBe(true);
  expect(taps.blocks(undefined, 1000 + TAP_PAUSE)).toBe(false);
});

test("drawing the same screen again starts no new pause", () => {
  const taps = new TapGuard();
  taps.show("welcome", [], 0);
  taps.show("home", [], 1000);
  taps.show("home", [], 1400);

  expect(taps.blocks(undefined, 1600)).toBe(false);
});

test("Stop, pain and dizzy buttons that were already there are never blocked", () => {
  const taps = new TapGuard();
  taps.show("asking set_end", ["pain", "dizzy", "stop"], 0);
  taps.show("paused", ["stop"], 1000);
  expect(taps.blocks("stop", 1001)).toBe(false);
  expect(taps.blocks(undefined, 1001)).toBe(true);
});

test("a way to stop that is new on this screen waits like any other button", () => {
  const taps = new TapGuard();
  taps.show("planning", ["stop"], 0);
  taps.show("asking set_end", ["pain", "dizzy", "stop"], 1000);

  expect(taps.blocks("stop", 1001)).toBe(false);
  expect(taps.blocks("pain", 1001)).toBe(true);
  expect(taps.blocks("dizzy", 1001)).toBe(true);
});

test("a change of buttons on the same screen is remembered for the next one", () => {
  const taps = new TapGuard();
  taps.show("home", [], 0);
  taps.show("home", ["stop"], 100);
  taps.show("ended", ["stop"], 1000);

  expect(taps.blocks("stop", 1001)).toBe(false);
});
