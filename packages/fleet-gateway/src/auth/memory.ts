/**
 * Users and their tokens in memory, for a test or a gateway embedded in a
 * program of its own: each user's role, and the tokens made for it, all gone
 * with the process.
 * @module @sleepymug/fleet-gateway/auth/memory
 */

import {randomBytes} from 'node:crypto';
import type {Authenticator} from './authenticator.ts';
import {USER_ID, type Role, type User} from './principal.ts';

/** Users in memory, and the authenticator of their tokens. */
export class MemoryUsers implements Authenticator {
  /** Each user's role, by its id. */
  private readonly roles = new Map<string, Role>();
  /** Each token's user, by the token. */
  private readonly tokens = new Map<string, string>();

  async authenticate(token: string): Promise<User | undefined> {
    const id = this.tokens.get(token);
    const role = id === undefined ? undefined : this.roles.get(id);
    return id === undefined || role === undefined ? undefined : {id, role};
  }

  /**
   * Add user `id` with `role`, or give one there `role`, and make a token of
   * its, given.
   */
  add(id: string, role: Role = 'user'): string {
    if (!USER_ID.test(id)) {
      throw new Error(
        `fleet: a user's id is lowercase letters, digits, ., _ and -, not ${JSON.stringify(id)}`,
      );
    }
    this.roles.set(id, role);
    const token = `fleet_${randomBytes(32).toString('base64url')}`;
    this.tokens.set(token, id);
    return token;
  }
}
