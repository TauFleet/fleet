/**
 * The gateway's users and their tokens (docs/fleet-gateway/index.md#users), as
 * the database has them: who a token is of, users added and made the admin,
 * and tokens made. A user or a token is removed through the gateway
 * (../gateway.ts), since it also closes the tunnels opened with it; here is the
 * records' part of that. Whether a caller may ask for any of it is checked by
 * its route (../api/users.ts).
 * @module @sleepymug/fleet-gateway/users/users
 */

import {Code, ConnectError} from '@connectrpc/connect';
import {demoteAdmin, dropUser, grantUser} from '../caps/granting.ts';
import type {Database} from '../db/database.ts';
import type {Platform} from '../platform.ts';
import {hashOf} from '../util/hash.ts';
import {needUser} from './present.ts';
import {type Principal, USER_ID} from './principal.ts';
import type {TokenRecord, UserRecord} from './records.ts';

/** The users, and their tokens. */
export class Users {
  constructor(
    private readonly db: Database,
    private readonly platform: Pick<Platform, 'log' | 'newToken' | 'now'>,
  ) {}

  /** The user a client that says `token` calls as; none for a token of none. */
  async authenticate(token: string): Promise<Principal | undefined> {
    const known = await this.db.records.tokens.withHash(hashOf(token));
    return known === undefined ? undefined : {user: known.user};
  }

  /** Whether any user has a token, to call with. */
  async canCall(): Promise<boolean> {
    return await this.db.records.tokens.hasAny();
  }

  /** Every user, those removed too, by id. */
  async list(): Promise<UserRecord[]> {
    return await this.db.records.users.list();
  }

  /** The gateway's admin; none before {@link addAdmin} adds it. */
  async admin(): Promise<UserRecord | undefined> {
    return await this.db.records.users.admin();
  }

  /**
   * Add a user, with a user's caps. An id some user has, or had, is refused.
   */
  async add(id: string): Promise<void> {
    await this.addAs(id, 'user');
  }

  /** Add the gateway's first admin, with the admin's caps. */
  async addAdmin(id: string): Promise<void> {
    await this.addAs(id, 'admin');
  }

  private async addAs(id: string, kind: 'admin' | 'user'): Promise<void> {
    checkId(id);
    const createdAt = this.platform.now().toISOString();
    await this.db.transaction(async records => {
      const known = await records.users.get(id);
      if (known !== undefined) throw idTaken(known);
      await records.users.add({id, admin: kind === 'admin', createdAt});
      await grantUser(records, id, kind);
    });
    this.platform.log(`added the ${kind} ${id}`);
  }

  /**
   * Make a user the admin, in place of the one there is. The admin's caps are
   * granted to it, and taken from the other and its boxes.
   */
  async setAdmin(id: string): Promise<void> {
    await this.db.transaction(async records => {
      const {admin} = await needUser(records, id);
      if (admin) return;
      const before = await records.users.admin();
      await records.users.setAdmin(id);
      if (before !== undefined) await demoteAdmin(records, before.id);
      await grantUser(records, id, 'admin');
    });
    this.platform.log(`made ${id} the admin`);
  }

  /**
   * The records' part of `FleetGateway.removeUser`: delete a user's sessions,
   * its password, its tokens, its caps and its private services, and keep its
   * id as removed. The admin, and a user that owns a box or a volume, are
   * refused.
   */
  async removeRecords(id: string): Promise<void> {
    const removedAt = this.platform.now().toISOString();
    await this.db.transaction(async records => {
      const {admin} = await needUser(records, id);
      if (admin) {
        throw new ConnectError(
          `fleet: ${id} is the gateway's admin: make another user the admin first, with \`fleet user admin <user>\``,
          Code.FailedPrecondition,
        );
      }
      const boxes = await records.boxes.ownedBy(id);
      if (boxes.length > 0) {
        throw new ConnectError(
          `fleet: ${id} owns ${boxes.join(', ')}: remove its boxes first`,
          Code.FailedPrecondition,
        );
      }
      const volumes = await records.volumes.ownedBy(id);
      if (volumes.length > 0) {
        throw new ConnectError(
          `fleet: ${id} owns ${volumes.join(', ')}: remove its volumes first`,
          Code.FailedPrecondition,
        );
      }
      await records.sessions.deleteOf(id);
      await records.passwords.deleteOf(id);
      await records.tokens.deleteOf(id);
      await dropUser(records, id);
      await records.users.setRemoved(id, removedAt);
    });
    this.platform.log(`removed the user ${id}`);
  }

  /** The tokens of a user, by name. */
  async tokens(user: string): Promise<TokenRecord[]> {
    return await this.db.transaction(async records => {
      await needUser(records, user);
      return await records.tokens.listOf(user);
    });
  }

  /**
   * Make a token of a user's, by a name none of its others has. This is the one
   * time it is said: its hash alone is kept.
   * @param createdBy - the user or the box whose call makes it, by its id; none
   *     if no call does.
   */
  async createToken(
    user: string,
    name: string,
    createdBy?: string,
  ): Promise<string> {
    if (name.trim() === '') {
      throw new ConnectError(
        'fleet: a token has a name, such as laptop, for the client that says it',
        Code.InvalidArgument,
      );
    }
    const token = `fleet_${this.platform.newToken()}`;
    const createdAt = this.platform.now().toISOString();
    await this.db.transaction(async records => {
      await needUser(records, user);
      const others = await records.tokens.listOf(user);
      if (others.some(other => other.name === name)) {
        throw new ConnectError(
          `fleet: ${user} has a token named ${name}: make this one by another name`,
          Code.AlreadyExists,
        );
      }
      const hash = hashOf(token);
      await records.tokens.add({user, name, hash, createdAt, createdBy});
    });
    this.platform.log(`made the token ${name} of ${user}`);
    return token;
  }

  /**
   * The records' part of `FleetGateway.removeToken`: delete a token of a
   * user's.
   * @returns its hash, by which the tunnels opened with it are known.
   */
  async removeTokenRecord(user: string, name: string): Promise<string> {
    const hash = await this.db.transaction(async records => {
      await needUser(records, user);
      const tokens = await records.tokens.listOf(user);
      const token = tokens.find(each => each.name === name);
      if (token === undefined) {
        throw new ConnectError(
          `fleet: ${user} has no token named ${name}`,
          Code.NotFound,
        );
      }
      await records.tokens.delete(user, name);
      return token.hash;
    });
    this.platform.log(`removed the token ${name} of ${user}`);
    return hash;
  }
}

/** Refuse an id that is no user's to have. */
function checkId(id: string): void {
  if (USER_ID.test(id)) return;
  throw new ConnectError(
    `fleet: a user's id is lowercase letters, digits, ., _ and -, a letter or a digit first, not ${JSON.stringify(id)}`,
    Code.InvalidArgument,
  );
}

/** A refusal: the id is `known`'s, a user there, or one removed. */
function idTaken({id, removedAt}: UserRecord): ConnectError {
  const message =
    removedAt === undefined
      ? `there is a user ${id}`
      : `${id} was removed, and its id is not taken again: add the user by another id`;
  return new ConnectError(`fleet: ${message}`, Code.AlreadyExists);
}
