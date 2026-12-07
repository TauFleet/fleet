/**
 * A token's hash, as the gateway keeps a token it knows: a box's, in its
 * record, and a user's, in the file of users.
 * @module @sleepymug/fleet-gateway/util/hash
 */

import {createHash} from 'node:crypto';

/** A token's hash: its SHA-256, in hex. */
export function hashOf(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
