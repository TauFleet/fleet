/**
 * Who calls the gateway: a call's principal, which its surface finds before
 * any handler runs. A client's call is its user's, by the token it says, on the
 * clients' socket and over TCP alike. A call on a box's own socket is the
 * box's, which is its owner's. What a call may do is what its principal holds,
 * its caps (docs/fleet-gateway/caps.md).
 * @module @sleepymug/fleet-gateway/users/principal
 */

import {
  Code,
  ConnectError,
  createContextKey,
  type HandlerContext,
} from '@connectrpc/connect';

/** A user's id: lowercase letters, digits, `.`, `_` and `-`. */
export const USER_ID: RegExp = /^[a-z0-9][a-z0-9._-]{0,63}$/u;

/** Who a call is from, or who holds a cap: a user, or a box of a user's. */
export interface Principal {
  /** The user, by its id: a box's owner, for a box. */
  readonly user: string;
  /** The box, by its id; none for the user itself, as its clients call. */
  readonly box?: string;
}

/**
 * What a principal is called where it is told of: the box's id, or the user's.
 */
export function nameOf({user, box}: Principal): string {
  return box ?? user;
}

/** Who a call is from, which the surface sets on every one. */
export const PRINCIPAL: ReturnType<
  typeof createContextKey<Principal | undefined>
> = createContextKey<Principal | undefined>(undefined);

/** Who makes the call `ctx` is of. */
export function principalOf(ctx: HandlerContext): Principal {
  const principal = ctx.values.get(PRINCIPAL);
  if (principal === undefined) {
    throw new ConnectError('fleet: the call has no principal', Code.Internal);
  }
  return principal;
}
