/**
 * The boxes the gateway made, one JSON file each in its home's `boxes/`,
 * so that a gateway started later knows them: what each was made with,
 * which is fixed once it is made, its lineage among it, and the tree its
 * helper last installed; its services' clients are those whose `call` it
 * holds as it starts (../caps/caps.ts). Whether its container is there, and
 * runs, is its driver's to say.
 * @module @sleepymug/fleet-gateway/boxes/registry
 */

import {
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import {join} from 'node:path';
import {BOX_ID} from '@sleepymug/fleet-protocol/wire';
import {compareText} from '../util/order.ts';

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
   * The hash of its token, SHA-256 in hex, by which its helper's calls are
   * known as its; the token itself is the box's alone.
   */
  token: string;
  /** When it was made, as an ISO date. */
  createdAt: string;
  /** Who made it: a user's id. */
  owner: string;
  /**
   * Its lineage: the box it was made for, which manages it and bounds what
   * it is granted, a box's program's own, or the one its maker named, then
   * that box's lineage, on up, each by its id, kept whatever is removed
   * since; none for one made for its user.
   */
  parents?: string[];
  /**
   * The digest of the tree its helper last installed whole; none before the
   * first, or while one is installed.
   */
  tree?: string;
}

/** Oldest first, by when each was made. */
export function byCreation(
  a: {readonly createdAt: string},
  b: {readonly createdAt: string},
): number {
  return compareText(a.createdAt, b.createdAt);
}

/** The records of the boxes the gateway made, a JSON file each. */
export class Registry {
  /** @param dir - the folder of the records, made when the first is written. */
  constructor(private readonly dir: string) {}

  async list(): Promise<BoxRecord[]> {
    let names: string[];
    try {
      names = await readdir(this.dir);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    }
    const ids = names
      .filter(name => name.endsWith('.json'))
      .map(name => name.slice(0, -'.json'.length))
      .filter(id => BOX_ID.test(id));
    const records = await Promise.all(ids.map(id => this.get(id)));
    return records.sort(byCreation);
  }

  async get(id: string): Promise<BoxRecord> {
    return JSON.parse(await readFile(this.file(id), 'utf8')) as BoxRecord;
  }

  /** Write a record whole, or not at all. */
  async put(record: BoxRecord): Promise<void> {
    await mkdir(this.dir, {recursive: true, mode: 0o700});
    const file = this.file(record.id);
    await writeFile(`${file}.new`, `${JSON.stringify(record, null, 2)}\n`, {
      mode: 0o600,
    });
    await rename(`${file}.new`, file);
  }

  async delete(id: string): Promise<void> {
    await rm(this.file(id), {force: true});
  }

  private file(id: string): string {
    if (!BOX_ID.test(id)) throw new Error(`fleet: no box ${id}`);
    return join(this.dir, `${id}.json`);
  }
}
