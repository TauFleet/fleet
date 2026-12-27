/**
 * The trees the gateway keeps, each a folder in the store. A folder is named by
 * its tree's digest (fleet-protocol's pack), so the same tree is kept once.
 * There are the helper's package, the services' packages, as their servers
 * upload them, the clients the gateway makes, and what those clients import.
 *
 * A tree comes in whole or not at all, and never changes once it is in. Its
 * folder is moved in, and then recorded (./records.ts), so a tree with a record
 * is there. It goes the other way round: its record first, then its folder
 * (./unused.ts).
 * @module @sleepymug/fleet-gateway/store/store
 */

import {randomBytes} from 'node:crypto';
import {mkdir, readdir, rename, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {digestOf, unpackTree} from '@sleepymug/fleet-protocol/pack';
import type {Database} from '../db/database.ts';
import type {Platform} from '../platform.ts';
import {messageOf} from '../util/error.ts';

const DIGEST = /^[0-9a-f]{64}$/u;
/** A folder on its way in, or out, which only a gateway that died leaves. */
const LEFTOVER = /^\.(?:incoming|outgoing)-/u;

/** A tree whose digest is not what was said of it. */
export class DigestMismatch extends Error {}

/** The trees in the store, each in a folder named by its digest. */
export class Store {
  /** @param dir - the folder of the trees, made with the first. */
  constructor(
    private readonly dir: string,
    private readonly db: Database,
    private readonly platform: Pick<Platform, 'log' | 'now'>,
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

  /**
   * Delete the folders of the trees that have no record, and those a gateway
   * that died left on their way in or out. No tree may be coming in meanwhile.
   * One that cannot be deleted is said in the log, and left.
   * @returns how many went.
   */
  async deleteUnrecorded(): Promise<number> {
    const recorded = new Set(await this.db.records.trees.list());
    const names = await readdir(this.dir);
    const unrecorded = names.filter(
      name => LEFTOVER.test(name) || (DIGEST.test(name) && !recorded.has(name)),
    );
    let deleted = 0;
    for (const name of unrecorded) {
      try {
        await this.deleteFolder(name);
        deleted++;
      } catch (error) {
        this.platform.log(
          `cannot delete ${join(this.dir, name)}, which nothing uses: ${messageOf(error)}`,
        );
      }
    }
    return deleted;
  }

  /**
   * Delete a folder of the store. It is moved out of its place first: if the
   * deletion is cut short, what is left of a tree is not taken for the tree.
   */
  private async deleteFolder(name: string): Promise<void> {
    const outgoing = this.passing('outgoing');
    await rename(join(this.dir, name), outgoing);
    await rm(outgoing, {recursive: true});
  }

  /** A new name in the store for a folder on its way in or out. */
  private passing(way: 'incoming' | 'outgoing'): string {
    return join(this.dir, `.${way}-${randomBytes(8).toString('hex')}`);
  }

  /** A folder of the store's own to write a tree in before it is in. */
  private async incoming(): Promise<string> {
    const dir = this.passing('incoming');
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
