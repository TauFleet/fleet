/**
 * What a file the gateway reads must hold, checked as it is read: its config
 * file (../config.ts), with its custom providers (../models/providers.ts),
 * and the file of users (../auth/file.ts).
 * @module @sleepymug/fleet-gateway/util/shape
 */

/** `value`, a mapping, its keys any. */
export function mapping(value: unknown, what: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`${what} is no mapping`);
  }
  return value as Record<string, unknown>;
}

/** `value`'s fields, each of `known`, as a mapping must have them. */
export function fields(
  value: unknown,
  what: string,
  known: readonly string[],
): Record<string, unknown> {
  mapping(value, what);
  for (const key of Object.keys(value as object)) {
    if (!known.includes(key)) {
      throw new Error(`${key} is no field of ${what}: ${known.join(', ')} are`);
    }
  }
  return value as Record<string, unknown>;
}

/** `value`, a string, not empty. */
export function text(value: unknown, what: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`${what} is a string, not empty`);
  }
  return value;
}
