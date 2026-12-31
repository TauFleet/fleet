/**
 * The records of the volumes the gateway made, and which boxes mount each. The
 * mounts themselves are recorded with their boxes (../boxes/records.ts), and
 * go with them; a volume that a box mounts cannot be deleted here, as the
 * database's references say.
 * @module @sleepymug/fleet-gateway/volumes/records
 */

import type {Handle, VolumesTable} from '../db/schema.ts';

/** A volume, as the gateway made it. */
export interface VolumeRecord {
  /** Its id, which names it in the box backend. */
  id: string;
  /** Whose it is: a user's id. */
  owner: string;
  /** What its user calls it, no other volume of the user's; none for none. */
  name?: string;
  /** When it was made, as an ISO date. */
  createdAt: string;
}

/** The records of the volumes the gateway made. */
export class VolumeRecords {
  constructor(private readonly handle: Handle) {}

  /** Every volume, oldest first. */
  async list(): Promise<VolumeRecord[]> {
    const rows = await this.handle
      .selectFrom('volumes')
      .selectAll()
      .orderBy('created_at')
      .execute();
    return rows.map(recordOf);
  }

  /** The volume `id`; none for one not there. */
  async get(id: string): Promise<VolumeRecord | undefined> {
    const row = await this.handle
      .selectFrom('volumes')
      .selectAll()
      .where('id', '=', id)
      .executeTakeFirst();
    return row === undefined ? undefined : recordOf(row);
  }

  /** The volume that `user` calls `name`; none for a name of none. */
  async named(user: string, name: string): Promise<VolumeRecord | undefined> {
    const row = await this.handle
      .selectFrom('volumes')
      .selectAll()
      .where('owner', '=', user)
      .where('name', '=', name)
      .executeTakeFirst();
    return row === undefined ? undefined : recordOf(row);
  }

  async add({id, owner, name, createdAt}: VolumeRecord): Promise<void> {
    const row: VolumesTable = {
      id,
      owner,
      name: name ?? null,
      created_at: createdAt,
    };
    await this.handle.insertInto('volumes').values(row).execute();
  }

  /** Delete a volume, which no box mounts. */
  async delete(id: string): Promise<void> {
    await this.handle.deleteFrom('volumes').where('id', '=', id).execute();
  }

  /** The volumes `user` owns, by their ids, oldest first. */
  async ownedBy(user: string): Promise<string[]> {
    const rows = await this.handle
      .selectFrom('volumes')
      .select('id')
      .where('owner', '=', user)
      .orderBy('created_at')
      .execute();
    return rows.map(({id}) => id);
  }

  /** The boxes that mount each volume, by the volume's id, oldest first. */
  async boxesByVolume(): Promise<ReadonlyMap<string, string[]>> {
    const rows = await this.mounting().execute();
    const boxes = new Map<string, string[]>();
    for (const {volume, id} of rows) {
      boxes.set(volume, [...(boxes.get(volume) ?? []), id]);
    }
    return boxes;
  }

  /** The boxes that mount volume `id`, by their ids, oldest first. */
  async mountedBy(id: string): Promise<string[]> {
    const rows = await this.mounting().where('volume', '=', id).execute();
    return rows.map(row => row.id);
  }

  /** Each volume a box mounts, with the box, once, oldest box first. */
  private mounting() {
    return this.handle
      .selectFrom('mounts')
      .innerJoin('boxes', 'boxes.id', 'mounts.box')
      .select(['mounts.volume', 'boxes.id', 'boxes.created_at'])
      .distinct()
      .orderBy('boxes.created_at');
  }
}

function recordOf(row: VolumesTable): VolumeRecord {
  return {
    id: row.id,
    owner: row.owner,
    name: row.name ?? undefined,
    createdAt: row.created_at,
  };
}
