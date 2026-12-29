// A simple drawn figure that shows each move, going between two poses.

type Point = [number, number];
interface Pose {
  head: Point;
  neck: Point;
  hip: Point;
  legs: Point[][];
  arms: Point[][];
}
interface Move {
  from: Pose;
  to: Pose;
  seconds: number;
  scene?: string;
}

const WALL = '<path class="scene" d="M172 40V228"/>';
const CHAIR = '<path class="scene" d="M42 118V226M42 178H88V226"/>';

const march = (lift: number, raised: "left" | "right"): Pose => {
  const up = (x: number): Point[] => [[x, 184 - lift * 0.5], [x, 226 - lift], [x + 8, 228 - lift]];
  const down = (x: number): Point[] => [[x, 184], [x, 226], [x + 8, 228]];
  const left = raised === "left";
  return {
    head: [100, 50],
    neck: [100, 74],
    hip: [100, 142],
    legs: [left ? up(86) : down(88), left ? down(112) : up(114)],
    arms: [
      [[78, 104], left ? [74, 134] : [92, 122]],
      [[122, 104], left ? [108, 122] : [126, 134]],
    ],
  };
};

const FIGURES: Record<string, Move> = {
  wall_push_ups: {
    seconds: 3,
    scene: WALL,
    from: { head: [106, 50], neck: [102, 74], hip: [86, 146], legs: [[[78, 186], [68, 226], [80, 228]]], arms: [[[136, 82], [168, 86]]] },
    to: { head: [138, 58], neck: [130, 80], hip: [100, 148], legs: [[[84, 186], [68, 226], [80, 228]]], arms: [[[142, 108], [168, 86]]] },
  },
  heel_drops: {
    seconds: 3,
    scene: WALL,
    from: { head: [104, 38], neck: [102, 62], hip: [100, 130], legs: [[[102, 170], [94, 208], [108, 228]]], arms: [[[134, 88], [168, 84]]] },
    to: { head: [104, 54], neck: [102, 78], hip: [100, 146], legs: [[[100, 186], [92, 226], [108, 228]]], arms: [[[134, 98], [168, 88]]] },
  },
  small_knee_bends: {
    seconds: 3,
    scene: WALL,
    from: { head: [104, 52], neck: [102, 76], hip: [98, 144], legs: [[[100, 186], [94, 226], [108, 228]]], arms: [[[134, 96], [168, 90]]] },
    to: { head: [102, 74], neck: [98, 98], hip: [82, 162], legs: [[[112, 192], [94, 226], [108, 228]]], arms: [[[132, 112], [168, 98]]] },
  },
  chair_stands: {
    seconds: 3,
    scene: CHAIR,
    from: { head: [108, 48], neck: [106, 72], hip: [104, 142], legs: [[[108, 184], [104, 226], [118, 228]]], arms: [[[116, 104], [122, 134]]] },
    to: { head: [82, 78], neck: [76, 102], hip: [66, 170], legs: [[[110, 176], [104, 226], [118, 228]]], arms: [[[88, 134], [106, 164]]] },
  },
  easy_steps: { seconds: 1.32, from: march(34, "left"), to: march(34, "right") },
  slow_steps: { seconds: 2, from: march(18, "left"), to: march(18, "right") },
  side_steps: {
    seconds: 1.8,
    from: { head: [86, 50], neck: [86, 74], hip: [86, 142], legs: [[[80, 184], [80, 226], [72, 228]], [[92, 184], [92, 226], [100, 228]]], arms: [[[68, 106], [66, 134]], [[104, 106], [106, 134]]] },
    to: { head: [112, 50], neck: [112, 74], hip: [112, 142], legs: [[[96, 184], [82, 226], [74, 228]], [[128, 184], [142, 226], [150, 228]]], arms: [[[92, 104], [84, 128]], [[132, 104], [140, 128]]] },
  },
};

const mix = (a: Point, b: Point, share: number): Point => [a[0] + (b[0] - a[0]) * share, a[1] + (b[1] - a[1]) * share];
const path = (points: Point[]) => "M" + points.map((point) => point.map((value) => value.toFixed(1)).join(" ")).join("L");

/** Draws the move into the element. Call the result to stop it. */
export function showMove(element: Element, name: string): () => void {
  const { from, to, seconds, scene = "" } = FIGURES[name];
  element.innerHTML = `<svg viewBox="8 16 184 220" aria-hidden="true">${scene}<path class="skin"/><path class="legs"/><path class="skirt"/><path class="body"/><path class="skin arms"/><path class="sleeves"/><g class="face"><circle class="bun" cx="-18" cy="1" r="9"/><circle class="skin-fill" r="16"/><path class="hair" d="M9 -13A16 16 0 1 0 -9 13C-7 3 -3 -6 9 -13Z"/><circle class="flower" cx="-12" cy="-9" r="3.4"/><circle class="flower" cx="-17" cy="-6" r="3.4"/><circle class="flower" cx="-11" cy="-3" r="3.4"/></g></svg>`;
  const part = (name: string) => element.querySelector(name)!;
  const [feet, legs, skirt, body, arms, sleeves, face] = [".skin", ".legs", ".skirt", ".body", ".arms", ".sleeves", ".face"].map(part);

  const draw = (share: number) => {
    const at = (a: Point, b: Point) => mix(a, b, share);
    const neck = at(from.neck, to.neck);
    const hip = at(from.hip, to.hip);
    const limbs = (a: Point[][], b: Point[][]) => a.map((limb, i) => limb.map((point, j) => at(point, b[i][j])));
    const [leg, arm] = [limbs(from.legs, to.legs), limbs(from.arms, to.arms)];
    const shoulder = mix(neck, hip, 0.08);
    feet.setAttribute("d", leg.map(([, ankle, toe]) => path([ankle, toe])).join(""));
    legs.setAttribute("d", leg.map(([knee, ankle]) => path([hip, knee, mix(knee, ankle, 0.82)])).join(""));
    // The long top reaches halfway down the thighs, and moves with them.
    skirt.setAttribute("d", leg.map(([knee]) => path([hip, mix(hip, knee, 0.5)])).join(""));
    body.setAttribute("d", path([shoulder, hip]));
    arms.setAttribute("d", arm.map((points) => path([shoulder, ...points])).join(""));
    sleeves.setAttribute("d", arm.map(([elbow]) => path([shoulder, mix(shoulder, elbow, 0.6)])).join(""));
    const [x, y] = at(from.head, to.head);
    face.setAttribute("transform", `translate(${x.toFixed(1)} ${y.toFixed(1)})`);
  };

  const started = performance.now();
  let frame = 0;
  const loop = (now: number) => {
    draw((1 - Math.cos(((now - started) / 1000 / seconds) * 2 * Math.PI)) / 2);
    frame = requestAnimationFrame(loop);
  };
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) draw(1);
  else frame = requestAnimationFrame(loop);
  return () => cancelAnimationFrame(frame);
}
