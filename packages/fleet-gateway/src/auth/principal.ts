/**
 * Who calls the gateway, its principal, as its surface finds it before any
 * handler runs, and what each may do: a user, the one a call's token is of,
 * or the gateway's owner, a user too, on its clients' socket without a token.
 * The owner and an admin may do everything; a user reaches the boxes it made
 * alone, admits no image and serves no public service.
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

/** A user, who calls: as an authenticator finds it, or the gateway's owner. */
export interface User {
  readonly id: string;
  readonly role: Role;
}

/**
 * The gateway's owner, user `id`, an admin, who calls on its clients' socket
 * without a token. A token's user of that id is the same user: its boxes and
 * its private services are the owner's.
 */
export function gatewayOwner(id: string): User {
  if (!USER_ID.test(id)) {
    throw new Error(
      `fleet: the gateway's owner is a user's id, lowercase letters, digits, ., _ and -, not ${JSON.stringify(id)}`,
    );
  }
  return {id, role: 'admin'};
}

/** Whether `user` may do everything. */
export function isAdmin(user: User): boolean {
  return user.role === 'admin';
}

/** Whether `user` reaches a box made by user `owner`. */
export function mayReach(user: User, owner: string): boolean {
  return isAdmin(user) || user.id === owner;
}

/** Refuse, unless `user` may do everything; `what` says what it asked. */
export function needAdmin(user: User, what: string): void {
  if (!isAdmin(user)) {
    throw new ConnectError(
      `fleet: ${what} is for an admin; ${user.id} is a user`,
      Code.PermissionDenied,
    );
  }
}

/** The principal of a call, which the surface sets on every one. */
export const PRINCIPAL: ReturnType<typeof createContextKey<User | undefined>> =
  createContextKey<User | undefined>(undefined);

/** Who makes the call `ctx` is of. */
export function principalOf(ctx: HandlerContext): User {
  const principal = ctx.values.get(PRINCIPAL);
  if (principal === undefined) {
    throw new ConnectError('fleet: the call has no principal', Code.Internal);
  }
  return principal;
}
