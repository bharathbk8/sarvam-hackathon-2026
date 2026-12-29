import { expect, test } from "vitest";
import { diamond, floor, ring } from "../src/kolam";

test.each([
  [2, 13],
  [3, 25],
])("a kolam reaching %i dots out has %i dots, and only closed lines", (reach, count) => {
  const { dots, lines } = diamond(reach);

  expect(dots).toHaveLength(count);
  expect(lines.length).toBeGreaterThan(0);
  for (const line of lines) {
    const start = line.slice(1, line.indexOf("C"));
    expect(line.endsWith(`${start}Z`)).toBe(true);
  }
});

test("a kolam has no line drawn twice", () => {
  const { lines } = diamond(3);

  expect(new Set(lines.map((line) => line.length)).size).toBeGreaterThan(1);
  expect(new Set(lines).size).toBe(lines.length);
});

test.each([1, 2, 5, 6, 7, 10])("with %i sets, each set has the same whole number of loops", (sets) => {
  const loops = ring(sets).split('r="2.6"').length - 1;

  expect(loops % sets).toBe(0);
  expect(loops).toBeGreaterThanOrEqual(10);
});

test("the drawings hold no broken numbers", () => {
  expect(floor() + ring(6)).not.toMatch(/NaN|undefined|Infinity/);
});
