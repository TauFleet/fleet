/**
 * The records of the gateway's users and of their tokens. A user removed keeps
 * its record, so that its id is not taken again. A token's record has its hash
 * alone.
 * @module @sleepymug/fleet-gateway/users/records
 */

import type {Handle, TokensTable, UsersTable} from '../db/schema.ts';

/** A user. */
export interface UserRecord {
  readonly id: string;
  /** Whether it is the gateway's admin, which one user is at most. */
  readonly admin: boolean;
  /** When it was added, as an ISO date. */
  readonly createdAt: string;
  /** When it was removed, as an ISO date; none for a user there is. */
  readonly removedAt?: string;
}

/** A token of a user's. */
export interface TokenRecord {
  /** The user, by its id. */
  readonly user: string;
  /** Its name, among its user's. */
  readonly name: string;
  /** Its hash (../util/hash.ts), by which the gateway knows it. */
  readonly hash: string;
  /** When it was made, as an ISO date. */
  readonly createdAt: string;
  /** The user or the box whose call made it, by its id; none if no call did. */
  readonly createdBy?: string;
}

/** The records of the users. */
export class UserRecords {
  constructor(private readonly handle: Handle) {}

  /** Every user, those removed too, by id. */
  async list(): Promise<UserRecord[]> {
    const rows = await this.handle
      .selectFrom('users')
      .selectAll()
      .orderBy('id')
      .execute();
    return rows.map(userOf);
  }

  /** The users there are, those removed left out. */
  async present(): Promise<UserRecord[]> {
    const rows = await this.handle
      .selectFrom('users')
      .selectAll()
      .where('removed_at', 'is', null)
      .execute();
    return rows.map(userOf);
  }

  /** The user `id`, there or removed; none for an id no user had. */
  async get(id: string): Promise<UserRecord | undefined> {
    const row = await this.handle
      .selectFrom('users')
      .selectAll()
      .where('id', '=', id)
      .executeTakeFirst();
    return row === undefined ? undefined : userOf(row);
  }

  /** The gateway's admin; none before the first is added. */
  async admin(): Promise<UserRecord | undefined> {
    const row = await this.handle
      .selectFrom('users')
      .selectAll()
      .where('admin', '=', 1)
      .executeTakeFirst();
    return row === undefined ? undefined : userOf(row);
  }

  async add({id, admin, createdAt}: UserRecord): Promise<void> {
    await this.handle
      .insertInto('users')
      .values({id, admin: admin ? 1 : 0, created_at: createdAt})
      .execute();
  }

  /** Make `id` the admin, in place of the one there is. */
  async setAdmin(id: string): Promise<void> {
    await this.handle
      .updateTable('users')
      .set({admin: 0})
      .where('admin', '=', 1)
      .execute();
    await this.handle
      .updateTable('users')
      .set({admin: 1})
      .where('id', '=', id)
      .execute();
  }

  /** Keep that `id` was removed at `removedAt`. */
  async setRemoved(id: string, removedAt: string): Promise<void> {
    await this.handle
      .updateTable('users')
      .set({removed_at: removedAt})
      .where('id', '=', id)
      .execute();
  }
}

/** The records of the users' tokens. */
export class TokenRecords {
  constructor(private readonly handle: Handle) {}

  /** The tokens of `user`, by name. */
  async listOf(user: string): Promise<TokenRecord[]> {
    const rows = await this.handle
      .selectFrom('tokens')
      .selectAll()
      .where('user', '=', user)
      .orderBy('name')
      .execute();
    return rows.map(tokenOf);
  }

  /** The token whose hash is `hash`; none for a hash of no token's. */
  async withHash(hash: string): Promise<TokenRecord | undefined> {
    const row = await this.handle
      .selectFrom('tokens')
      .selectAll()
      .where('sha256', '=', hash)
      .executeTakeFirst();
    return row === undefined ? undefined : tokenOf(row);
  }

  /** Whether any user has a token. */
  async hasAny(): Promise<boolean> {
    const row = await this.handle
      .selectFrom('tokens')
      .select('name')
      .limit(1)
      .executeTakeFirst();
    return row !== undefined;
  }

  async add(token: TokenRecord): Promise<void> {
    await this.handle
      .insertInto('tokens')
      .values({
        user: token.user,
        name: token.name,
        sha256: token.hash,
        created_at: token.createdAt,
        created_by: token.createdBy ?? null,
      })
      .execute();
  }

  async delete(user: string, name: string): Promise<void> {
    await this.handle
      .deleteFrom('tokens')
      .where('user', '=', user)
      .where('name', '=', name)
      .execute();
  }

  /** Delete every token of `user`'s. */
  async deleteOf(user: string): Promise<void> {
    await this.handle.deleteFrom('tokens').where('user', '=', user).execute();
  }
}

function userOf(row: UsersTable): UserRecord {
  return {
    id: row.id,
    admin: row.admin === 1,
    createdAt: row.created_at,
    removedAt: row.removed_at ?? undefined,
  };
}

function tokenOf(row: TokensTable): TokenRecord {
  return {
    user: row.user,
    name: row.name,
    hash: row.sha256,
    createdAt: row.created_at,
    createdBy: row.created_by ?? undefined,
  };
}
