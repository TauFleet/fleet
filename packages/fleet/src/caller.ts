/**
 * Who calls a service, as the gateway says, in the `fleet-caller-bin`
 * header of each call it carries over the service's tunnel: a box, with
 * its labels and the user that made it, or a client, with the user whose
 * token it said. A server serves its calls over that tunnel alone, so the
 * header is the gateway's, never the caller's own.
 * @module @sleepymug/fleet/caller
 */

import {Code, ConnectError, type HandlerContext} from '@connectrpc/connect';
import type {Caller} from '@sleepymug/fleet-protocol/gateway';
import {decodeCaller, HEADERS} from '@sleepymug/fleet-protocol/wire';

/** Who makes the call `ctx` is of. */
export function callerOf(ctx: HandlerContext): Caller {
  const header = ctx.requestHeader.get(HEADERS.caller);
  if (header === null) {
    throw new ConnectError(
      'fleet: the call says no caller: a service is called through the gateway alone',
      Code.PermissionDenied,
    );
  }
  return decodeCaller(header);
}

/** The box a call comes from; a call from elsewhere fails. */
export function boxOf(ctx: HandlerContext): {
  id: string;
  labels: Readonly<Record<string, string>>;
  owner: string;
} {
  const {from} = callerOf(ctx);
  if (from.case !== 'box') {
    throw new ConnectError(
      'fleet: this service takes calls from boxes alone',
      Code.PermissionDenied,
    );
  }
  const {id, labels, owner} = from.value;
  return {id, labels, owner};
}

/**
 * The user a call is of, by its id: the user that made the calling box, or
 * the user whose token the client said.
 */
export function userOf(ctx: HandlerContext): string {
  const {from} = callerOf(ctx);
  switch (from.case) {
    case 'box':
      return from.value.owner;
    case 'client':
      return from.value.user;
    default:
      throw new ConnectError(
        'fleet: the gateway says no caller of the call',
        Code.PermissionDenied,
      );
  }
}
