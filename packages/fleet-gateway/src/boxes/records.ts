/**
 * The records of the boxes the gateway made. Each says what the box was made
 * with, its lineage and the volumes it mounts too, which never change, and the
 * tree its helper last installed. Whether its container is there, and runs, is
 * its driver's to say.
 * @module @sleepymug/fleet-gateway/boxes/records
 */

import type {BoxesTable, Handle, MountsTable} from '../db/schema.ts';
import type {VolumeMount} from '../volumes/driver.ts';

/** A box, as the gateway made it. */
export interface BoxRecord {
  /** Its id, which names its container. */
  id: string;
  /** The admitted image it runs, by its name. */
  image: string;
  /** That image, as its backend knew it when the box was made. */
  imageId: string;
  /** That image, as its backend names it, as admitted when the box was made. */
  imageRef: string;
  /** What that image is for, as admitted then; empty for nothing. */
  imageDescription: string;
  /** The image's Node, which runs the helper. */
  node: string;
  /** That Node's version. */
  nodeVersion: string;
  /** The digest of the helper copied into it, as the store keeps it. */
  helper: string;
  labels: Record<string, string>;
  /**
   * The environment of every process in it, its services' and its creator's.
   */
  env: Record<string, string>;
  /**
   * The hash of its token (../util/hash.ts), by which its helper's calls are
   * known. The token itself is the box's alone.
   */
  tokenHash: string;
  /** When it was made, as an ISO date. */
  createdAt: string;
  /** Who made it: a user's id. */
  owner: string;
  /**
   * Its lineage, by their ids: the box it was made for, then that box's own
   * lineage; none for a box made for its user. It stays when a box in it is
   * removed.
   */
  parents: string[];
  /** The volumes it mounts, by their paths. */
  mounts: VolumeMount[];
  /**
   * The digest of its services' tree, as its helper last installed it whole;
   * none before the first, or while one is installed.
   */
  installedTree?: string;
}

/** The records of the boxes the gateway made. */
export class BoxRecords {
  constructor(private readonly handle: Handle) {}

  /** Every box, oldest first. */
  async list(): Promise<BoxRecord[]> {
    const rows = await this.handle
      .selectFrom('boxes')
      .selectAll()
      .orderBy('created_at')
      .execute();
    const lineage = await this.handle
      .selectFrom('lineage')
      .select(['box', 'parent'])
      .orderBy('depth')
      .execute();
    const parents = new Map<string, string[]>(rows.map(({id}) => [id, []]));
    for (const {box, parent} of lineage) {
      parents.get(box)?.push(parent);
    }
    const mounts = Map.groupBy(
      await this.mountRows().execute(),
      row => row.box,
    );
    return rows.map(row =>
      recordOf(row, parents.get(row.id) ?? [], mounts.get(row.id) ?? []),
    );
  }

  /** The box `id`; none for one not there. */
  async get(id: string): Promise<BoxRecord | undefined> {
    const row = await this.handle
      .selectFrom('boxes')
      .selectAll()
      .where('id', '=', id)
      .executeTakeFirst();
    if (row === undefined) return undefined;
    const lineage = await this.handle
      .selectFrom('lineage')
      .select('parent')
      .where('box', '=', id)
      .orderBy('depth')
      .execute();
    return recordOf(
      row,
      lineage.map(({parent}) => parent),
      await this.mountRows().where('box', '=', id).execute(),
    );
  }

  /** The mounts of every box, by their paths. */
  private mountRows() {
    return this.handle.selectFrom('mounts').selectAll().orderBy('path');
  }

  /** The helpers the boxes were made with, by their digests, each once. */
  async helpers(): Promise<string[]> {
    const rows = await this.handle
      .selectFrom('boxes')
      .select('helper')
      .distinct()
      .execute();
    return rows.map(({helper}) => helper);
  }

  async add(record: BoxRecord): Promise<void> {
    await this.handle.insertInto('boxes').values(rowOf(record)).execute();
    await this.addLineage(record);
    await this.addMounts(record);
  }

  private async addLineage(record: BoxRecord): Promise<void> {
    if (record.parents.length === 0) return;
    const lineage = record.parents.map((parent, i) => ({
      box: record.id,
      depth: i + 1,
      parent,
    }));
    await this.handle.insertInto('lineage').values(lineage).execute();
  }

  private async addMounts({id, mounts}: BoxRecord): Promise<void> {
    if (mounts.length === 0) return;
    const rows = mounts.map(({volume, path, readOnly}) => ({
      box: id,
      path,
      volume,
      read_only: readOnly ? 1 : 0,
    }));
    await this.handle.insertInto('mounts').values(rows).execute();
  }

  /** Delete a box, with its lineage, its mounts, and what it holds. */
  async delete(id: string): Promise<void> {
    await this.handle.deleteFrom('boxes').where('id', '=', id).execute();
  }

  /** Keep a box's environment. */
  async setEnv(id: string, env: Record<string, string>): Promise<void> {
    await this.handle
      .updateTable('boxes')
      .set({env: JSON.stringify(env)})
      .where('id', '=', id)
      .execute();
  }

  /** Keep the digest of the tree a box's helper installed, or that of none. */
  async setInstalledTree(id: string, tree: string | undefined): Promise<void> {
    await this.handle
      .updateTable('boxes')
      .set({installed_tree: tree ?? null})
      .where('id', '=', id)
      .execute();
  }

  /**
   * The box whose token's hash is `hash`, by its id; none for a hash of none.
   */
  async withTokenHash(hash: string): Promise<string | undefined> {
    const row = await this.handle
      .selectFrom('boxes')
      .select('id')
      .where('token_sha256', '=', hash)
      .executeTakeFirst();
    return row?.id;
  }

  /** The boxes `user` owns, by their ids, oldest first. */
  async ownedBy(user: string): Promise<string[]> {
    const rows = await this.handle
      .selectFrom('boxes')
      .select('id')
      .where('owner', '=', user)
      .orderBy('created_at')
      .execute();
    return rows.map(({id}) => id);
  }

  /**
   * The boxes made for box `id`, and for those, on down, by their ids, the last
   * made first.
   */
  async madeUnder(id: string): Promise<string[]> {
    const rows = await this.handle
      .selectFrom('lineage')
      .innerJoin('boxes', 'boxes.id', 'lineage.box')
      .select('boxes.id')
      .where('lineage.parent', '=', id)
      .orderBy('boxes.created_at', 'desc')
      .execute();
    return rows.map(row => row.id);
  }

  /**
   * The lineage of box `id`, without the boxes in it that are gone.
   */
  async parentsThere(id: string): Promise<string[]> {
    const rows = await this.handle
      .selectFrom('lineage')
      .innerJoin('boxes', 'boxes.id', 'lineage.parent')
      .select('boxes.id')
      .where('lineage.box', '=', id)
      .orderBy('lineage.depth')
      .execute();
    return rows.map(row => row.id);
  }
}

function rowOf(record: BoxRecord): BoxesTable {
  return {
    id: record.id,
    owner: record.owner,
    image: record.image,
    image_id: record.imageId,
    image_ref: record.imageRef,
    image_description: record.imageDescription,
    node: record.node,
    node_version: record.nodeVersion,
    helper: record.helper,
    labels: JSON.stringify(record.labels),
    env: JSON.stringify(record.env),
    token_sha256: record.tokenHash,
    created_at: record.createdAt,
    installed_tree: record.installedTree ?? null,
  };
}

function recordOf(
  row: BoxesTable,
  parents: string[],
  mounts: readonly MountsTable[],
): BoxRecord {
  return {
    id: row.id,
    image: row.image,
    imageId: row.image_id,
    imageRef: row.image_ref,
    imageDescription: row.image_description,
    node: row.node,
    nodeVersion: row.node_version,
    helper: row.helper,
    labels: JSON.parse(row.labels) as Record<string, string>,
    env: JSON.parse(row.env) as Record<string, string>,
    tokenHash: row.token_sha256,
    createdAt: row.created_at,
    owner: row.owner,
    parents,
    mounts: mounts.map(mount => ({
      volume: mount.volume,
      path: mount.path,
      readOnly: mount.read_only === 1,
    })),
    installedTree: row.installed_tree ?? undefined,
  };
}
