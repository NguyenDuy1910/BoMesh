/** A round top for the axis, so its lines are numbers people say. */
export function niceMax(value: number): number {
  if (value <= 4) return 4;
  const p = 10 ** Math.floor(Math.log10(value));
  return [1, 2, 3, 4, 5, 6, 8, 10].map((k) => k * p).find((x) => x >= value) ?? value;
}
