/**
 * fleet.gateway.v1's `Users`, served from the gateway's users
 * (../users/users.ts). Listing, adding and removing users, and making one the
 * admin, are for a holder of `fleet:users.admin` alone. A user's tokens are for
 * its own clients to list, make and remove, and for such a holder.
 * @module @sleepymug/fleet-gateway/api/users
 */

import {create} from '@bufbuild/protobuf';
import {timestampFromDate} from '@bufbuild/protobuf/wkt';
import type {ConnectRouter} from '@connectrpc/connect';
import {
  type Token,
  TokenSchema,
  type User,
  Users,
  UserSchema,
} from '@sleepymug/fleet-protocol/gateway';
import type {FleetGateway} from '../gateway.ts';
import {OWN_CAPS} from '../own/fleet.ts';
import {nameOf, principalOf, type Principal} from '../users/principal.ts';
import type {TokenRecord, UserRecord} from '../users/records.ts';

/** The routes of `Users`, each call as `gateway` does it. */
export function usersRoutes(
  gateway: FleetGateway,
): (router: ConnectRouter) => void {
  const {users} = gateway;
  const needUsers = (by: Principal, what: string): Promise<void> =>
    gateway.caps.need(by, OWN_CAPS.users, what);
  /**
   * Whose tokens a call asks for: `user`'s, or, for none, its caller's own. A
   * client may ask for its own user's. Anyone else, a box of that user's too,
   * needs `fleet:users.admin`: a prompt may steer a box, and a user's token
   * would let it do all its user may.
   */
  const ownerOf = async (user: string, by: Principal): Promise<string> => {
    const owner = user === '' ? by.user : user;
    const isOwn = by.box === undefined && owner === by.user;
    if (!isOwn) await needUsers(by, `reaching the tokens of ${owner}`);
    return owner;
  };
  return router =>
    router.service(Users, {
      list: async (_req, ctx) => {
        await needUsers(principalOf(ctx), 'listing the users');
        const listed = await users.list();
        return {users: listed.map(userOf)};
      },
      add: async ({user}, ctx) => {
        await needUsers(principalOf(ctx), 'adding a user');
        await users.add(user);
        return {};
      },
      remove: async ({user}, ctx) => {
        await needUsers(principalOf(ctx), 'removing a user');
        await gateway.removeUser(user);
        return {};
      },
      setAdmin: async ({user}, ctx) => {
        await needUsers(principalOf(ctx), 'making a user the admin');
        await users.setAdmin(user);
        return {};
      },
      listTokens: async ({user}, ctx) => {
        const owner = await ownerOf(user, principalOf(ctx));
        const tokens = await users.tokens(owner);
        return {tokens: tokens.map(tokenOf)};
      },
      createToken: async ({user, name}, ctx) => {
        const by = principalOf(ctx);
        const owner = await ownerOf(user, by);
        const token = await users.createToken(owner, name, nameOf(by));
        return {token};
      },
      removeToken: async ({user, name}, ctx) => {
        const owner = await ownerOf(user, principalOf(ctx));
        await gateway.removeToken(owner, name);
        return {};
      },
    });
}

function userOf({id, admin, createdAt, removedAt}: UserRecord): User {
  const user = create(UserSchema, {
    id,
    admin,
    createdAt: timestampFromDate(new Date(createdAt)),
  });
  if (removedAt !== undefined) {
    user.removedAt = timestampFromDate(new Date(removedAt));
  }
  return user;
}

function tokenOf({name, createdAt, createdBy = ''}: TokenRecord): Token {
  return create(TokenSchema, {
    name,
    createdAt: timestampFromDate(new Date(createdAt)),
    createdBy,
  });
}
