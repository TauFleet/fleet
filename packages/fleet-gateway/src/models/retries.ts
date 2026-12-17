/**
 * How the gateway tries a call of a model again (./models.ts), as its config
 * says, `retry`: at most so many times after the first, while none of the
 * response has reached the caller, waiting before each as long as the
 * provider asked, if it asked no longer than the longest wait, else a wait of
 * its own, doubled each time, give or take a tenth; and how long a response
 * may fall silent before it is given up, `stallMs`.
 * @module @sleepymug/fleet-gateway/models/retries
 */

import {fields} from '../util/shape.ts';

/** How a call is tried again. */
export interface RetryPolicy {
  /** How many times, at most, after its first attempt; 0 tries each once. */
  readonly retries: number;
  /** The first wait of the gateway's own, in ms, doubled each time after. */
  readonly delayMs: number;
  /**
   * The longest wait, in ms, the gateway's own and the one a provider asks
   * alike: a provider that asks a longer one is not asked again.
   */
  readonly maxDelayMs: number;
}

/** The policy without a config's. */
export const DEFAULT_RETRY: RetryPolicy = {
  retries: 5,
  delayMs: 500,
  maxDelayMs: 60_000,
};

/** How long a response falls silent before it is given up, by default. */
export const DEFAULT_STALL_MS = 300_000;

/** The longest a timer waits. */
const MAX_TIMER_MS = 2 ** 31 - 1;

/**
 * How long to wait before attempt `attempt` + 1 after attempt `attempt`
 * failed, `retryAfterMs` the wait its provider asked, if it asked one; none,
 * when it is not tried again.
 * @param random - a number in [0, 1), which the wait is given or taken a
 *     tenth by.
 */
export function waitOf(
  policy: RetryPolicy,
  attempt: number,
  retryAfterMs: number | undefined,
  random: () => number = Math.random,
): number | undefined {
  if (attempt > policy.retries) return undefined;
  if (retryAfterMs !== undefined) {
    return retryAfterMs <= policy.maxDelayMs ? retryAfterMs : undefined;
  }
  const doubled = Math.min(
    policy.delayMs * 2 ** Math.min(attempt - 1, 52),
    policy.maxDelayMs,
  );
  return Math.min(
    Math.round(doubled * (0.9 + 0.2 * random())),
    policy.maxDelayMs,
  );
}

/**
 * The policy the config's `retry` says, what it leaves out as {@link
 * DEFAULT_RETRY} has it.
 * @throws when it is not one, saying why.
 */
export function readRetry(value: unknown, at: string): RetryPolicy {
  const said = fields(value, at, ['retries', 'delayMs', 'maxDelayMs']);
  const retries =
    said.retries === undefined
      ? DEFAULT_RETRY.retries
      : wholeNumber(said.retries, `${at}.retries`, 0);
  const delayMs =
    said.delayMs === undefined
      ? DEFAULT_RETRY.delayMs
      : wholeNumber(said.delayMs, `${at}.delayMs`, 1);
  const maxDelayMs =
    said.maxDelayMs === undefined
      ? Math.max(DEFAULT_RETRY.maxDelayMs, delayMs)
      : wholeNumber(said.maxDelayMs, `${at}.maxDelayMs`, 1);
  if (delayMs > maxDelayMs) {
    throw new Error(`${at}.delayMs is longer than ${at}.maxDelayMs`);
  }
  return {retries, delayMs, maxDelayMs};
}

/**
 * The time `value` says, in ms, a whole number of at least 1.
 * @throws when it is not one, saying why.
 */
export function readMs(value: unknown, at: string): number {
  return wholeNumber(value, at, 1);
}

/** A whole number of at least `least`, which a timer can wait. */
function wholeNumber(value: unknown, at: string, least: number): number {
  if (
    typeof value !== 'number' ||
    !Number.isInteger(value) ||
    value < least ||
    value > MAX_TIMER_MS
  ) {
    throw new Error(
      `${at} is a whole number, from ${String(least)} to ${String(MAX_TIMER_MS)}`,
    );
  }
  return value;
}
