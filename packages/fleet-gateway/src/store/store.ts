/**
 * The trees the gateway keeps, each a folder in the store. A folder is named by
 * its tree's digest (fleet-protocol's pack), so the same tree is kept once.
 * There are the helper's package, the services' packages, as their servers
 * upload them, the clients the gateway makes, and what those clients import.
 *
 * A tree comes in whole or not at all, and never changes once it is in. Its
 * folder is moved in, and then recorded (./records.ts), so a tree with a record
 * is there.
 * @module @sleepymug/fleet-gateway/store/store
 */

import {randomBytes} from 'node:crypto';
import {mkdir, rename, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {digestOf, unpackTree} from '@sleepymug/fleet-protocol/pack';
import type {Database} from '../db/database.ts';
import type {Platform} from '../platform.ts';

const DIGEST = /^[0-9a-f]{64}$/u;

/** A tree whose digest is not what was said of it. */
export class DigestMismatch extends Error {}

/** The trees in the store, each in a folder named by its digest. */
export class Store {
  /** @param dir - the folder of the trees, made with the first. */
  constructor(
    private readonly dir: string,
    private readonly db: Database,
    private readonly platform: Pick<Platform, 'now'>,
  ) {}

  /** Where the tree with `digest` is. */
  path(digest: string): string {
    if (!DIGEST.test(digest)) {
      throw new Error(`fleet: ${JSON.stringify(digest)} is no digest`);
    }
    return join(this.dir, digest);
  }

  async has(digest: string): Promise<boolean> {
    return await this.db.records.trees.has(digest);
  }

  /** Take in the tree `archive` carries, which must have `digest`. */
  async receive(
    digest: string,
    archive: AsyncIterable<Uint8Array>,
  ): Promise<void> {
    const incoming = await this.incoming();
    try {
      await unpackTree(archive, incoming, {what: `the tree ${digest}`});
      const found = await digestOf(incoming);
      if (found !== digest) {
        throw new DigestMismatch(
          `fleet: the tree said to be ${digest} is ${found}`,
        );
      }
      await this.settle(incoming, digest);
    } finally {
      await rm(incoming, {recursive: true, force: true});
    }
  }

  /**
   * Take in the tree `write` writes in the folder it is given, and give its
   * digest.
   */
  async make(write: (dir: string) => Promise<void>): Promise<string> {
    const incoming = await this.incoming();
    try {
      await write(incoming);
      const digest = await digestOf(incoming);
      await this.settle(incoming, digest);
      return digest;
    } finally {
      await rm(incoming, {recursive: true, force: true});
    }
  }

  /** A folder of the store's own to write a tree in before it is in. */
  private async incoming(): Promise<string> {
    const dir = join(this.dir, `.incoming-${randomBytes(8).toString('hex')}`);
    await mkdir(dir, {recursive: true, mode: 0o700});
    return dir;
  }

  /** Move the tree of `digest` in, unless its folder is, and record it. */
  private async settle(incoming: string, digest: string): Promise<void> {
    await rename(incoming, this.path(digest)).catch(
      (error: NodeJS.ErrnoException) => {
        // The same tree is there: a folder that is, is whole.
        if (error.code !== 'ENOTEMPTY' && error.code !== 'EEXIST') throw error;
      },
    );
    await this.db.records.trees.add(digest, this.platform.now());
  }
}
