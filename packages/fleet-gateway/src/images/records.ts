/**
 * The images the gateway admitted, a row of the database each, by name: what
 * each name was given, the image as the box backend knew it then, and what the
 * compatibility check found and asked.
 * @module @sleepymug/fleet-gateway/images/records
 */

import type {Handle, ImagesTable} from '../db/schema.ts';

/** An image, as the gateway admitted it. */
export interface ImageRecord {
  name: string;
  /** The image, as the backend names it. */
  ref: string;
  /** The image itself, as the backend knew it then, which boxes run. */
  id: string;
  /** Its Node, by its absolute path, which runs the helper. */
  node: string;
  /** That Node's version. */
  nodeVersion: string;
  description: string;
  /** When it was admitted, as an ISO date. */
  admittedAt: string;
  /**
   * What the compatibility check asked as it admitted it; an image admitted
   * against other requirements is checked again.
   */
  asked: string;
}

/** The records of the images admitted. */
export class ImageRecords {
  constructor(private readonly handle: Handle) {}

  /** Every image admitted, by name. */
  async list(): Promise<ImageRecord[]> {
    const rows = await this.handle
      .selectFrom('images')
      .selectAll()
      .orderBy('name')
      .execute();
    return rows.map(recordOf);
  }

  /** The image admitted by `name`; none if none is. */
  async get(name: string): Promise<ImageRecord | undefined> {
    const row = await this.handle
      .selectFrom('images')
      .selectAll()
      .where('name', '=', name)
      .executeTakeFirst();
    return row === undefined ? undefined : recordOf(row);
  }

  /** Keep a record, in place of the one its name had. */
  async put(record: ImageRecord): Promise<void> {
    const row = rowOf(record);
    await this.handle
      .insertInto('images')
      .values(row)
      .onConflict(conflict => conflict.column('name').doUpdateSet(row))
      .execute();
  }

  async delete(name: string): Promise<void> {
    await this.handle.deleteFrom('images').where('name', '=', name).execute();
  }
}

function rowOf(record: ImageRecord): ImagesTable {
  return {
    name: record.name,
    ref: record.ref,
    image_id: record.id,
    node: record.node,
    node_version: record.nodeVersion,
    description: record.description,
    admitted_at: record.admittedAt,
    asked: record.asked,
  };
}

function recordOf(row: ImagesTable): ImageRecord {
  return {
    name: row.name,
    ref: row.ref,
    id: row.image_id,
    node: row.node,
    nodeVersion: row.node_version,
    description: row.description,
    admittedAt: row.admitted_at,
    asked: row.asked,
  };
}
