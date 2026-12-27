/**
 * A token's hash, all the gateway keeps of a token it knows, a box's or a
 * user's.
 * @module @sleepymug/fleet-gateway/util/hash
 */

import {createHash} from 'node:crypto';

/** A token's hash: its SHA-256, in hex. */
export function hashOf(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
