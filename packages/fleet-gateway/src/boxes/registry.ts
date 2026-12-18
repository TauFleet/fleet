/**
 * The boxes the gateway made, one JSON file each in its home's `boxes/`,
 * so that a gateway started later knows them: what each was made with,
 * which is fixed once it is made, its services among it, and the tree its
 * helper last installed. Whether its container is there, and runs, is its
 * driver's to say.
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

/**
 * A service of a box: its name, its spec as it was when the box was made, and
 * which service of that name it is, the public one, or the private one of the
 * box's owner, which its calls go to alone.
 */
export interface BoxService {
  name: string;
  spec: string;
  public: boolean;
}

/**
 * A capability a box holds (docs/fleet-gateway/caps.md), as its maker granted
 * it; one of a service by its name, `public` too, the service it resolved
 * to as the box was made, the public one, or its owner's own, which its
 * calls go to alone.
 */
export interface BoxGrant {
  cap: string;
  public?: boolean;
}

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
  services: BoxService[];
  /** What it holds, as its maker granted it. */
  grants: BoxGrant[];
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
   * Its lineage, for a box a box's program made: the box that made it, then
   * that box's lineage, on up, each by its id, kept whatever is removed
   * since; none for one a client made.
   */
  parents?: string[];
  /**
   * The digest of the tree its helper last installed whole; none before the
   * first, or while one is installed.
   */
  tree?: string;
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
    return records.sort((a, b) =>
      a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0,
    );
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
