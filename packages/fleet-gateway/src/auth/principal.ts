/**
 * Who calls the gateway, its principal, as its surface finds it before any
 * handler runs: the user a call's token is of, on the clients' socket and over
 * TCP alike; or, on a box's own socket, the box, which acts for its owner, as
 * the user does. A user reaches what is its own alone: its boxes, its
 * services and its credentials; the gateway's admin, one user, alone changes
 * what every user shares, the images admitted, the public services and the
 * public credentials (docs/fleet-gateway/fleet.md).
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

/** A user, as an authenticator finds it. */
export interface User {
  readonly id: string;
}

/**
 * Who a call is from: a client, the user its token is of; or a box's program,
 * on the box's own socket, the box, `box`, acting for its owner, the user
 * `id`.
 */
export interface Principal extends User {
  /** The box the call is from; none for a client's. */
  readonly box?: string;
  /** Whether its user is the gateway's admin. */
  readonly admin: boolean;
}

/**
 * Refuse, unless `by`'s user is the gateway's admin; `what` says what it
 * asked.
 */
export function needAdmin(by: Principal, what: string): void {
  if (!by.admin) {
    throw new ConnectError(
      `fleet: ${what} is for the gateway's admin, which ${by.id} is not`,
      Code.PermissionDenied,
    );
  }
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
