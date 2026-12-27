/**
 * What this installation of the gateway is, made once, as a gateway first
 * opens in its home, and kept in its database.
 * @module @sleepymug/fleet-gateway/installation/installation
 */

import {randomUUID} from 'node:crypto';
import type {Database} from '../db/database.ts';
import type {Installation} from './records.ts';

/** The installation `db` keeps, made if it keeps none. */
export async function installationOf(db: Database): Promise<Installation> {
  return await db.transaction(async records => {
    const kept = await records.installation.get();
    if (kept !== undefined) return kept;
    const made: Installation = {deviceId: randomUUID()};
    await records.installation.add(made);
    return made;
  });
}
