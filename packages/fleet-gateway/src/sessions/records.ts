/**
 * The records of the users' passwords, each as its hash (./passwords.ts), and
 * of the sessions signed in, each by its secret's hash.
 * @module @sleepymug/fleet-gateway/sessions/records
 */

import type {Handle} from '../db/schema.ts';

/** A session. */
export interface SessionRecord {
  /** Its secret's hash (../util/hash.ts), by which the gateway knows it. */
  readonly hash: string;
  /** Whose it is, by its id. */
  readonly user: string;
  /**
   * The hash of the token it was signed in with, with which it goes; none for
   * one signed in with a password.
   */
  readonly tokenHash?: string;
  /** When it was signed in, as an ISO date. */
  readonly createdAt: string;
  /** When it ends, as an ISO date. */
  readonly expiresAt: string;
}

/** The records of the users' passwords. */
export class PasswordRecords {
  constructor(private readonly handle: Handle) {}

  /** What is kept of `user`'s password; none for a user that has none. */
  async get(user: string): Promise<string | undefined> {
    const row = await this.handle
      .selectFrom('passwords')
      .select('hash')
      .where('user', '=', user)
      .executeTakeFirst();
    return row?.hash;
  }

  /** Keep `hash`, set at `setAt`, in place of what is kept of `user`'s. */
  async put(user: string, hash: string, setAt: string): Promise<void> {
    await this.handle
      .insertInto('passwords')
      .values({user, hash, set_at: setAt})
      .onConflict(conflict =>
        conflict.column('user').doUpdateSet({hash, set_at: setAt}),
      )
      .execute();
  }

  async deleteOf(user: string): Promise<void> {
    await this.handle
      .deleteFrom('passwords')
      .where('user', '=', user)
      .execute();
  }
}

/** The records of the sessions. */
export class SessionRecords {
  constructor(private readonly handle: Handle) {}

  /** The user whose session's hash is `hash`, unless it ended by `now`. */
  async userOf(hash: string, now: string): Promise<string | undefined> {
    const row = await this.handle
      .selectFrom('sessions')
      .select('user')
      .where('sha256', '=', hash)
      .where('expires_at', '>', now)
      .executeTakeFirst();
    return row?.user;
  }

  async add(session: SessionRecord): Promise<void> {
    await this.handle
      .insertInto('sessions')
      .values({
        sha256: session.hash,
        user: session.user,
        token: session.tokenHash ?? null,
        created_at: session.createdAt,
        expires_at: session.expiresAt,
      })
      .execute();
  }

  async delete(hash: string): Promise<void> {
    await this.handle
      .deleteFrom('sessions')
      .where('sha256', '=', hash)
      .execute();
  }

  /** Delete every session of `user`'s, but the one whose hash is `kept`. */
  async deleteOf(user: string, kept?: string): Promise<void> {
    await this.handle
      .deleteFrom('sessions')
      .where('user', '=', user)
      .where('sha256', 'is not', kept ?? null)
      .execute();
  }

  /** Delete every session that ended by `now`. */
  async deleteEnded(now: string): Promise<void> {
    await this.handle
      .deleteFrom('sessions')
      .where('expires_at', '<=', now)
      .execute();
  }
}
