/**
 * Which trees the store has (./store.ts), a row of the database each: a tree
 * whose row is there is in the store, whole.
 * @module @sleepymug/fleet-gateway/trees
 */

import type {Handle} from './db/schema.ts';

/** The records of the trees in the store, by their digests. */
export class TreeRecords {
  constructor(private readonly handle: Handle) {}

  async has(digest: string): Promise<boolean> {
    const row = await this.handle
      .selectFrom('trees')
      .select('digest')
      .where('digest', '=', digest)
      .executeTakeFirst();
    return row !== undefined;
  }

  /** Record a tree that came in at `addedAt`; one there already stays as is. */
  async add(digest: string, addedAt: Date): Promise<void> {
    await this.handle
      .insertInto('trees')
      .values({digest, added_at: addedAt.toISOString()})
      .onConflict(conflict => conflict.doNothing())
      .execute();
  }
}
