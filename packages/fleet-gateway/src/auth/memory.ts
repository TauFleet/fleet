/**
 * Users and their tokens in memory, for a test or a gateway embedded in a
 * program of its own: the tokens made for each user, and the admin, all gone
 * with the process.
 * @module @sleepymug/fleet-gateway/auth/memory
 */

import {randomBytes} from 'node:crypto';
import type {Authenticator} from './authenticator.ts';
import {USER_ID, type User} from './principal.ts';

/** Users in memory, and the authenticator of their tokens. */
export class MemoryUsers implements Authenticator {
  /** Each token's user, by the token. */
  private readonly tokens = new Map<string, string>();
  /** The admin, by its id. */
  private adminId: string | undefined;

  async authenticate(token: string): Promise<User | undefined> {
    const id = this.tokens.get(token);
    return id === undefined ? undefined : {id};
  }

  async admin(): Promise<string | undefined> {
    return this.adminId;
  }

  /**
   * Add user `id`, the admin if `admin`, in place of any other, and make a
   * token of its, given.
   */
  add(id: string, admin = false): string {
    if (!USER_ID.test(id)) {
      throw new Error(
        `fleet: a user's id is lowercase letters, digits, ., _ and -, not ${JSON.stringify(id)}`,
      );
    }
    if (admin) this.adminId = id;
    const token = `fleet_${randomBytes(32).toString('base64url')}`;
    this.tokens.set(token, id);
    return token;
  }
}
