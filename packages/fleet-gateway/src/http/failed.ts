/**
 * What the gateway's surface makes of a failure it did not mean, one that is
 * no ConnectError: its own bug, which its log has, and its caller does not.
 * @module @sleepymug/fleet-gateway/http/failed
 */

import {Code, ConnectError} from '@connectrpc/connect';

/** A failure as the log has it: an error's stack, or the value as text. */
export function traceOf(error: unknown): string {
  return error instanceof Error
    ? (error.stack ?? error.message)
    : String(error);
}

/**
 * What a caller is told of the failure of `what`: a ConnectError as it is;
 * anything else logged, and said to be internal alone.
 */
export function refusalOf(
  error: unknown,
  what: string,
  log: (message: string) => void,
): ConnectError {
  if (error instanceof ConnectError) return error;
  log(`${what} failed: ${traceOf(error)}`);
  return new ConnectError('fleet: the gateway failed', Code.Internal);
}
