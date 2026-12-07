/**
 * Who calls the gateway, its principal, as its surface finds it before any
 * handler runs, and what each may do. The gateway's owner, on its clients'
 * socket without a token, and an admin may do everything; a user reaches the
 * boxes it made alone, and admits no image and serves no service.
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

/** A user, as an authenticator finds it. */
export interface User {
  readonly id: string;
  readonly role: Role;
}

/** Who calls: the gateway's owner, or a user. */
export type Principal = {readonly kind: 'owner'} | ({kind: 'user'} & User);

/** The gateway's owner, on its clients' socket without a token. */
export const OWNER: Principal = {kind: 'owner'};

/** Whether `principal` may do everything. */
export function isAdmin(principal: Principal): boolean {
  return principal.kind === 'owner' || principal.role === 'admin';
}

/** The owner a box `principal` makes is stamped with: a user's id, or none. */
export function ownerIdOf(principal: Principal): string {
  return principal.kind === 'owner' ? '' : principal.id;
}

/** Whether `principal` reaches a box made by `owner`. */
export function mayReach(principal: Principal, owner: string): boolean {
  return isAdmin(principal) || ownerIdOf(principal) === owner;
}

/** Refuse, unless `principal` may do everything; `what` says what it asked. */
export function needAdmin(principal: Principal, what: string): void {
  if (!isAdmin(principal)) {
    throw new ConnectError(
      `fleet: ${what} is for an admin; ${ownerIdOf(principal)} is a user`,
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
