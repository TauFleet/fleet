/**
 * What finds the user a token is of, which the gateway is given, never loads:
 * the file of users (./file.ts), or another kept elsewhere, as a database.
 * @module @sleepymug/fleet-gateway/auth/authenticator
 */

import type {User} from './principal.ts';

/** Finds the user a token is of. */
export interface Authenticator {
  /** The user `token` is of, or undefined if it is none's. */
  authenticate(token: string): Promise<User | undefined>;
}
