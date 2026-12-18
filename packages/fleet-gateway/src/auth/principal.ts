/**
 * Who calls the gateway, its principal, as its surface finds it before any
 * handler runs, and what each may do: the user a call's token is of, on the
 * clients' socket and over TCP alike; or, on a box's own socket, the box,
 * which acts for its owner, as a user. An admin may do everything; a user
 * reaches the boxes it made alone, admits no image and serves no public
 * service; a box reaches the boxes it made, and theirs, alone
 * (docs/fleet-gateway/fleet.md).
 * @module @sleepymug/fleet-gateway/auth/principal
 */

import {
  Code,
  ConnectError,
  createContextKey,
  type HandlerContext,
} from '@connectrpc/connect';

/** What a user may do: everything, or its own boxes. */
export type Role = 'admin' | 'user';

/** A user's id: lowercase letters, digits, `.`, `_` and `-`. */
export const USER_ID: RegExp = /^[a-z0-9][a-z0-9._-]{0,63}$/u;

/** A user, as an authenticator finds it: every call's principal. */
export interface User {
  readonly id: string;
  readonly role: Role;
}

/**
 * Who a call is from: a client, the user its token is of; or a box's program,
 * on the box's own socket, the box, `box`, acting for its owner, the user
 * `id`, as a user, `role` `user`, whatever the owner's own role.
 */
export interface Principal extends User {
  /** The box the call is from; none for a client's. */
  readonly box?: string;
}

/** A call from box `box`, of `owner`'s, as its principal. */
export function boxPrincipal(box: string, owner: string): Principal {
  return {id: owner, role: 'user', box};
}

/** Whether `user` may do everything: an admin. */
export function isAdmin(user: User): boolean {
  return user.role === 'admin';
}

/** Refuse, unless `user` may do everything; `what` says what it asked. */
export function needAdmin(user: Principal, what: string): void {
  if (!isAdmin(user)) {
    throw new ConnectError(
      `fleet: ${what} is for an admin; ${user.box === undefined ? `${user.id} is a user` : `${user.box} is a box`}`,
      Code.PermissionDenied,
    );
  }
}

/**
 * Refuse a box's call, which `what` says, as what a user does as a client
 * alone.
 */
export function needClient(by: Principal, what: string): void {
  if (by.box !== undefined) {
    throw new ConnectError(
      `fleet: ${what} is for a user, as a client; ${by.box} is a box`,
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
