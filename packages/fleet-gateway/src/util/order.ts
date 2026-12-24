/**
 * The order things are listed in.
 * @module @sleepymug/fleet-gateway/util/order
 */

/** Compare `a` and `b` for a sort, by their characters' codes. */
export function compareText(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}
