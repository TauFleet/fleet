/**
 * What finds the user a token is of, and the gateway's admin, which the
 * gateway is given, never loads: the file of users (./file.ts), or another
 * kept elsewhere, as a database.
 * @module @sleepymug/fleet-gateway/auth/authenticator
 */

import type {User} from './principal.ts';

/** Finds the user a token is of, and the gateway's admin. */
export interface Authenticator {
  /** The user `token` is of, or undefined if it is none's. */
  authenticate(token: string): Promise<User | undefined>;
  /**
   * The gateway's admin, by its id, the one user granted the admin's caps,
   * those that change what every user shares; undefined for none.
   */
  admin(): Promise<string | undefined>;
}
