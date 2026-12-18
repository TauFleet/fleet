/**
 * Who calls the gateway, its principal, as its surface finds it before any
 * handler runs: the user a call's token is of, on the clients' socket and
 * over TCP alike; or, on a box's own socket, the box, which acts for its
 * owner. What each may do is what it holds (../caps/access.ts).
 * @module @sleepymug/fleet-gateway/auth/principal
 */

import {
  Code,
  ConnectError,
  createContextKey,
  type HandlerContext,
} from '@connectrpc/connect';

/** A user's id: lowercase letters, digits, `.`, `_` and `-`. */
export const USER_ID: RegExp = /^[a-z0-9][a-z0-9._-]{0,63}$/u;

/**
 * A user, as an authenticator finds it: every call's principal, and the
 * capabilities it is granted (../caps/caps.ts).
 */
export interface User {
  readonly id: string;
  readonly grants: readonly string[];
}

/**
 * Who a call is from: a client, the user its token is of; or a box's program,
 * on the box's own socket, the box, `box`, acting for its owner, the user
 * `id`, holding what it was granted as it was made, `grants`, alone.
 */
export interface Principal extends User {
  /** The box the call is from; none for a client's. */
  readonly box?: string;
}

/** Who a call is from, which the surface sets on every one. */
export const PRINCIPAL: ReturnType<
  typeof createContextKey<Principal | undefined>
> = createContextKey<Principal | undefined>(undefined);

/** Who makes the call `ctx` is of. */
export function principalOf(ctx: HandlerContext): Principal {
  const user = ctx.values.get(PRINCIPAL);
  if (user === undefined) {
    throw new ConnectError('fleet: the call has no principal', Code.Internal);
  }
  return user;
}
