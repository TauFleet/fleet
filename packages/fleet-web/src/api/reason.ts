/** Why the gateway refused a call, where its message is not enough. */

import {ConnectError} from '@connectrpc/connect';
import {
  type CheckImageResponse,
  CheckImageResponseSchema,
  FailureSchema,
  type Reason,
} from '@sleepymug/fleet-protocol/gateway';

/** The reason an error of the gateway's gives, if it gives one. */
export function reasonOf(error: unknown): Reason | undefined {
  if (!(error instanceof ConnectError)) return undefined;
  return error.findDetails(FailureSchema)[0]?.reason;
}

/** The compatibility check's report, of a refusal of an image that failed. */
export function reportOf(error: unknown): CheckImageResponse | undefined {
  if (!(error instanceof ConnectError)) return undefined;
  return error.findDetails(CheckImageResponseSchema)[0];
}
