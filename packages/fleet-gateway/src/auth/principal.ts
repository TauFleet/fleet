/**
 * Who calls the gateway, its principal, as its surface finds it before any
 * handler runs, and what each may do: a user, the one a call's token is of,
 * or no user, on its clients' socket without a token. No user and an admin
 * may do everything; a user reaches the boxes it made alone, admits no image
 * and serves no public service.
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

/** A user, as an authenticator finds it. */
export interface User {
  readonly id: string;
  readonly role: Role;
}

/**
 * Who makes a call: a user, or none, no user, on the gateway's clients'
 * socket without a token.
 */
export interface Principal {
  readonly user: User | undefined;
}

/** No user, who calls on the gateway's clients' socket without a token. */
export const NO_USER: Principal = {user: undefined};

/** Whether `principal` may do everything: no user, or an admin. */
export function isAdmin({user}: Principal): boolean {
  return user === undefined || user.role === 'admin';
}

/**
 * Whether `principal` reaches a box made by user `owner`, or by no user,
 * without one: one that may do everything reaches every box; a user, those
 * it made alone.
 */
export function mayReach(
  principal: Principal,
  owner: string | undefined,
): boolean {
  const {user} = principal;
  return isAdmin(principal) || (user !== undefined && user.id === owner);
}

/** Refuse, unless `principal` may do everything; `what` says what it asked. */
export function needAdmin({user}: Principal, what: string): void {
  if (user !== undefined && user.role !== 'admin') {
    throw new ConnectError(
      `fleet: ${what} is for an admin; ${user.id} is a user`,
      Code.PermissionDenied,
    );
  }
}

/** The principal of a call, which the surface sets on every one. */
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
