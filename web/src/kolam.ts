// Draws the kolams: lines looped around dots, as drawn with rice flour at the door of a home.

type Point = [number, number];

// Drawn large, because browsers measure the length of very small curves badly.
export const SCALE = 10;

/** A closed curve through the points, smooth at each one. */
function smooth(points: Point[]): string {
  const at = (i: number) => points[(i + points.length) % points.length];
  const show = ([x, y]: Point) => `${(x * SCALE).toFixed(1)} ${(y * SCALE).toFixed(1)}`;
  let path = `M${show(at(0))}`;
  for (let i = 0; i < points.length; i++) {
    const [before, from, to, after] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    const leave: Point = [from[0] + (to[0] - before[0]) / 5, from[1] + (to[1] - before[1]) / 5];
    const arrive: Point = [to[0] - (after[0] - from[0]) / 5, to[1] - (after[1] - from[1]) / 5];
    path += `C${show(leave)} ${show(arrive)} ${show(to)}`;
  }
  return path + "Z";
}

/**
 * The lines of a kolam on a diamond of dots, `reach` dots out from the middle.
 * A line runs slantwise between the dots. It crosses another between two dots,
 * and turns back where the dots end.
 */
export function diamond(reach: number): { dots: Point[]; lines: string[] } {
  const isDot = (x: number, y: number) => Math.abs(x) + Math.abs(y) <= reach * 2;
  const dots: Point[] = [];
  for (let x = -reach; x <= reach; x++)
    for (let y = -reach; y <= reach; y++) if (Math.abs(x) + Math.abs(y) <= reach) dots.push([x * 2, y * 2]);

  // The place between two neighbours, or between a dot and the outside.
  const sides = (x: number, y: number) => {
    const across = Math.abs(x) % 2 === 1;
    return across ? { across, a: isDot(x - 1, y), b: isDot(x + 1, y) } : { across, a: isDot(x, y - 1), b: isDot(x, y + 1) };
  };
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const [dotX, dotY] of dots) {
    for (const slant of [1, -1]) {
      let [x, y, dx, dy] = [dotX + 1, dotY, -1, slant];
      if (seen.has(`${x} ${y} ${dx} ${dy}`)) continue;
      const points: Point[] = [];
      while (!seen.has(`${x} ${y} ${dx} ${dy}`)) {
        seen.add(`${x} ${y} ${dx} ${dy}`);
        const { across, a, b } = sides(x, y);
        // At the edge the line swings out a little, around the last dot.
        const out = a && b ? 0 : a ? 0.35 : -0.35;
        points.push(across ? [x + out, y] : [x, y + out]);
        x += dx;
        y += dy;
        const next = sides(x, y);
        // The same line walked the other way is the same line.
        seen.add(`${x} ${y} ${-dx} ${-dy}`);
        if (!(next.a && next.b)) {
          if (next.across) dx = -dx;
          else dy = -dy;
        }
      }
      if (points.length > 2) lines.push(smooth(points));
    }
  }
  return { dots, lines };
}

const LOOPS = 12; // about this many around the ring, so that one set is still a pretty shape

/** Two lines twisted around a ring of dots. Every set draws the same number of loops. */
export function ring(sets: number): string {
  const loops = sets * Math.max(1, Math.round(LOOPS / sets));
  const [middle, swing] = [99, 11];
  const place = (share: number, radius: number) => {
    const angle = share * 2 * Math.PI - Math.PI / 2;
    return `${(radius * Math.cos(angle)).toFixed(1)} ${(radius * Math.sin(angle)).toFixed(1)}`;
  };
  const steps = loops * 12;
  const line = (side: number) => {
    const points = [];
    for (let i = 0; i <= steps; i++) points.push(place(i / steps, middle + side * swing * Math.sin((i / 12) * Math.PI)));
    return "M" + points.join("L");
  };
  let dots = "";
  for (let i = 0; i < loops; i++) {
    const [x, y] = place((i + 0.5) / loops, middle).split(" ");
    dots += `<circle cx="${x}" cy="${y}" r="2.6"/>`;
  }
  const lines = [1, -1]
    .map((side) => `<path class="faint" d="${line(side)}"/><path class="drawn" pathLength="1" d="${line(side)}"/>`)
    .join("");
  return `<svg viewBox="-114 -114 228 228" aria-hidden="true"><circle class="disc" r="82"/>${dots}${lines}</svg>`;
}

/** A small kolam for one day: only the dots until she has moved that day. */
export function day(drawn: boolean): string {
  const { dots, lines } = diamond(1);
  return (
    `<svg viewBox="-36 -36 72 72" aria-hidden="true">` +
    dots.map(([x, y]) => `<circle cx="${x * SCALE}" cy="${y * SCALE}" r="3.6"/>`).join("") +
    (drawn ? lines.map((d) => `<path d="${d}"/>`).join("") : "") +
    "</svg>"
  );
}

/** The whole kolam for the first screen and the ending. It draws itself once. */
export function floor(reach = 3): string {
  const { dots, lines } = diamond(reach);
  const size = (reach * 2 + 2) * SCALE;
  return (
    `<svg viewBox="${-size} ${-size} ${size * 2} ${size * 2}" aria-hidden="true">` +
    dots.map(([x, y]) => `<circle cx="${x * SCALE}" cy="${y * SCALE}" r="2.4"/>`).join("") +
    lines.map((d, i) => `<path pathLength="1" style="--turn:${i}" d="${d}"/>`).join("") +
    "</svg>"
  );
}
