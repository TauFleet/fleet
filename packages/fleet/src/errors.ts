/**
 * The gateway's failures, as its client reads them: each a `ConnectError`,
 * with its code, and the gateway's reason for it, if it gave one.
 * @module @sleepymug/fleet/errors
 */

import {ConnectError} from '@connectrpc/connect';
import {
  type CheckImageResponse,
  CheckImageResponseSchema,
  FailureSchema,
  Reason,
} from '@sleepymug/fleet-protocol/gateway';

/** No gateway answers at the address. */
export class FleetUnreachable extends Error {
  constructor(
    readonly address: string,
    cause?: unknown,
  ) {
    super(
      `no gateway answers at ${address}; start one with \`fleet-gateway\``,
      {
        cause,
      },
    );
  }
}

/** The gateway's reason for a failure, if it gave one. */
export function reasonOf(error: unknown): Reason | undefined {
  return error instanceof ConnectError
    ? error.findDetails(FailureSchema)[0]?.reason
    : undefined;
}

/**
 * The compatibility check's report that an image's refusal, `NOT_COMPATIBLE`,
 * carries, if it carries one.
 */
export function reportOf(error: unknown): CheckImageResponse | undefined {
  return error instanceof ConnectError
    ? error.findDetails(CheckImageResponseSchema)[0]
    : undefined;
}

export {Reason};
