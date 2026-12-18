/**
 * Users and their tokens in memory, for a test or a gateway embedded in a
 * program of its own: what each user is granted, and the tokens made for it,
 * all gone with the process.
 * @module @sleepymug/fleet-gateway/auth/memory
 */

import {randomBytes} from 'node:crypto';
import type {Authenticator} from './authenticator.ts';
import {checkCap} from '../caps/caps.ts';
import {USER_ID, type User} from './principal.ts';

/** Users in memory, and the authenticator of their tokens. */
export class MemoryUsers implements Authenticator {
  /** What each user is granted, by its id. */
  private readonly grants = new Map<string, readonly string[]>();
  /** Each token's user, by the token. */
  private readonly tokens = new Map<string, string>();

  async authenticate(token: string): Promise<User | undefined> {
    const id = this.tokens.get(token);
    const grants = id === undefined ? undefined : this.grants.get(id);
    return id === undefined || grants === undefined ? undefined : {id, grants};
  }

  /**
   * Add user `id`, granted `grants`, or grant one there `grants` in place of
   * what it was, and make a token of its, given.
   */
  add(id: string, grants: readonly string[] = []): string {
    if (!USER_ID.test(id)) {
      throw new Error(
        `fleet: a user's id is lowercase letters, digits, ., _ and -, not ${JSON.stringify(id)}`,
      );
    }
    for (const cap of grants) {
      checkCap(cap);
    }
    this.grants.set(id, [...grants]);
    const token = `fleet_${randomBytes(32).toString('base64url')}`;
    this.tokens.set(token, id);
    return token;
  }
}
