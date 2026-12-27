/**
 * The record of the installation, one row of the database.
 * @module @sleepymug/fleet-gateway/installation/records
 */

import type {Handle} from '../db/schema.ts';

/** What the installation keeps. */
export interface Installation {
  /** Its id, as a login of a models' provider that needs one says it. */
  readonly deviceId: string;
}

/** The record of the installation, one alone. */
export class InstallationRecords {
  constructor(private readonly handle: Handle) {}

  /** What the installation keeps; undefined before it is made. */
  async get(): Promise<Installation | undefined> {
    const row = await this.handle
      .selectFrom('installation')
      .select('device_id')
      .executeTakeFirst();
    return row === undefined ? undefined : {deviceId: row.device_id};
  }

  async add({deviceId}: Installation): Promise<void> {
    await this.handle
      .insertInto('installation')
      .values({id: 1, device_id: deviceId})
      .execute();
  }
}
