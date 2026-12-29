/**
 * The sessions people sign in to (docs/fleet-gateway/index.md#sessions), with
 * their user's password, or with a token of its, as the database has them. A
 * session's secret is its browser's, which says it on each call; the gateway
 * keeps its hash.
 * @module @sleepymug/fleet-gateway/sessions/sessions
 */

import {Code, ConnectError} from '@connectrpc/connect';
import type {Database} from '../db/database.ts';
import type {Platform} from '../platform.ts';
import {needUser} from '../users/present.ts';
import type {Principal} from '../users/principal.ts';
import {hashOf} from '../util/hash.ts';
import {Passwords} from './passwords.ts';

/** How long a session lasts. */
const SESSION_MS = 30 * 24 * 60 * 60 * 1000;

/** The fewest characters a password has: it can be guessed over the network. */
const SHORTEST_PASSWORD = 8;

/** A session just signed in. */
export interface SignedIn {
  /** Whose it is, by its id. */
  readonly user: string;
  /** What its browser says, said this once. */
  readonly secret: string;
  readonly expiresAt: Date;
}

/** The sessions, and the passwords they are signed in with. */
export class Sessions {
  private readonly passwords = new Passwords();

  constructor(
    private readonly db: Database,
    private readonly platform: Pick<Platform, 'log' | 'newToken' | 'now'>,
  ) {}

  /** The user a client that says `secret` calls as; none once it ended. */
  async authenticate(secret: string): Promise<Principal | undefined> {
    const now = this.platform.now().toISOString();
    const {sessions} = this.db.records;
    const user = await sessions.userOf(hashOf(secret), now);
    return user === undefined ? undefined : {user};
  }

  /** Sign `user` in, whose password is `password`; else refused. */
  async signInWithPassword(user: string, password: string): Promise<SignedIn> {
    const kept = await this.db.records.passwords.get(user);
    if (!(await this.passwords.matches(password, kept))) {
      this.platform.log(`refused a sign-in as ${JSON.stringify(user)}`);
      throw new ConnectError(
        'fleet: no user has that id and password',
        Code.Unauthenticated,
      );
    }
    return await this.db.transaction(async records => {
      // It may have been set since, or its user removed.
      if ((await records.passwords.get(user)) !== kept) throw changed();
      return await this.add(records.sessions, user);
    });
  }

  /** Sign in the user whose token `token` is; else refused. */
  async signInWithToken(token: string): Promise<SignedIn> {
    return await this.db.transaction(async records => {
      const known = await records.tokens.withHash(hashOf(token));
      if (known === undefined) {
        throw new ConnectError(
          'fleet: no user has that token',
          Code.Unauthenticated,
        );
      }
      return await this.add(records.sessions, known.user, known.hash);
    });
  }

  /** Keep a new session of `user`'s, and drop those that ended. */
  private async add(
    sessions: Database['records']['sessions'],
    user: string,
    tokenHash?: string,
  ): Promise<SignedIn> {
    const now = this.platform.now();
    const expiresAt = new Date(now.getTime() + SESSION_MS);
    const secret = this.platform.newToken();
    await sessions.deleteEnded(now.toISOString());
    await sessions.add({
      hash: hashOf(secret),
      user,
      tokenHash,
      createdAt: now.toISOString(),
      expiresAt: expiresAt.toISOString(),
    });
    return {user, secret, expiresAt};
  }

  /** End the session whose secret is `secret`, if it is one. */
  async signOut(secret: string): Promise<void> {
    await this.db.records.sessions.delete(hashOf(secret));
  }

  /** Whether `user` has a password to sign in with. */
  async hasPassword(user: string): Promise<boolean> {
    return (await this.db.records.passwords.get(user)) !== undefined;
  }

  /**
   * Set `user`'s password, and end its sessions, but the one whose secret is
   * `current`.
   */
  async setPassword(
    user: string,
    password: string,
    current?: string,
  ): Promise<void> {
    if ([...password].length < SHORTEST_PASSWORD) {
      throw new ConnectError(
        `fleet: a password has at least ${SHORTEST_PASSWORD} characters`,
        Code.InvalidArgument,
      );
    }
    const hash = await this.passwords.hash(password);
    const setAt = this.platform.now().toISOString();
    const kept = current === undefined ? undefined : hashOf(current);
    await this.db.transaction(async records => {
      await needUser(records, user);
      await records.passwords.put(user, hash, setAt);
      await records.sessions.deleteOf(user, kept);
    });
    this.platform.log(`set the password of ${user}`);
  }
}

/** A refusal: the password was set again as one signed in with the old. */
function changed(): ConnectError {
  return new ConnectError(
    'fleet: the password changed meanwhile: sign in again',
    Code.Unauthenticated,
  );
}
