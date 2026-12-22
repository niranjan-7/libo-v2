/** Scroll progress to film time: the plan rests first, and the book rests once it faces you. */
const PACE: [number, number][] = [
  [0, 0],
  [0.04, 0],
  [0.36, 0.34],
  [0.62, 0.62],
  [0.8, 0.88],
  [0.93, 0.945],
  [1, 1],
];

function along(points: [number, number][], x: number): number {
  const at = Math.min(1, Math.max(0, x));
  const i = Math.max(1, points.findIndex(([a]) => a >= at));
  const [a0, b0] = points[i - 1];
  const [a1, b1] = points[i];
  return a1 === a0 ? b1 : b0 + ((b1 - b0) * (at - a0)) / (a1 - a0);
}

export const filmTime = (progress: number) => along(PACE, progress);

// Film time stands still over the first rest, so going back starts from the end of it.
const BACK = PACE.slice(1).map(([p, f]): [number, number] => [f, p]);

/** The scroll progress at which a moment of the film is on screen. */
export const progressAt = (time: number) => along(BACK, time);
