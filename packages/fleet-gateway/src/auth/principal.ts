/**
 * Who calls the gateway, its principal, as its surface finds it before any
 * handler runs, and what each may do: the user a call's token is of, on the
 * clients' socket and over TCP alike. An admin may do everything; a user
 * reaches the boxes it made alone, admits no image and serves no public
 * service.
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

/** Whether `user` may do everything: an admin. */
export function isAdmin(user: User): boolean {
  return user.role === 'admin';
}

/**
 * Whether `user` reaches a box made by user `owner`: an admin reaches every
 * box; a user, those it made alone.
 */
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

/** The user of a call, which the surface sets on every one. */
export const PRINCIPAL: ReturnType<typeof createContextKey<User | undefined>> =
  createContextKey<User | undefined>(undefined);

/** Who makes the call `ctx` is of. */
export function principalOf(ctx: HandlerContext): User {
  const user = ctx.values.get(PRINCIPAL);
  if (user === undefined) {
    throw new ConnectError('fleet: the call has no principal', Code.Internal);
  }
  return user;
}
