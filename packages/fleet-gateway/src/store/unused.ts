/**
 * The specs and the trees that nothing uses, deleted as the gateway starts.
 * Each upgrade of a service, or of the gateway, leaves those of before it.
 *
 * It is done before the gateway is served. Later, a server may have staged a
 * spec, or uploaded a package, that nothing refers to yet.
 * @module @sleepymug/fleet-gateway/store/unused
 */

import type {Helper} from '../boxes/helper.ts';
import type {Database} from '../db/database.ts';
import type {Records} from '../db/records.ts';
import type {OwnServices} from '../own/index.ts';
import type {Platform} from '../platform.ts';
import type {Spec} from '../services/records.ts';
import {messageOf} from '../util/error.ts';
import type {Store} from './store.ts';

/** What deleting the unused is built on. */
export interface UnusedDeps {
  db: Database;
  store: Store;
  helper: Helper;
  /** The gateway's own services' specs. */
  own: OwnServices;
  /** The digest of what the clients import. */
  runtime: string;
  platform: Pick<Platform, 'log'>;
}

/** What this gateway uses of its own, staged. No record says it is used. */
interface Current {
  /** The helper it makes boxes with, by its digest. */
  readonly helper: string;
  /** What the clients import, by its digest. */
  readonly runtime: string;
  /** Its own services' specs. */
  readonly own: readonly Spec[];
}

/** The specs and the trees used, by their digests. */
interface Used {
  readonly specs: ReadonlySet<string>;
  readonly trees: ReadonlySet<string>;
}

/**
 * Delete the specs and the trees that nothing uses, and say in the log how many
 * went. If it fails, as it does while Docker is down, the log says so, and what
 * is left is left for the next start.
 */
export async function deleteUnused(deps: UnusedDeps): Promise<void> {
  const {db, store, platform} = deps;
  try {
    const current = await currentOf(deps);
    const specs = await db.transaction(async records => {
      const used = await usedOf(records, current);
      // The specs first, since they refer to trees.
      const deleted = await records.specs.deleteBut(used.specs);
      await records.trees.deleteBut(used.trees);
      return deleted;
    });
    const folders = await store.deleteUnrecorded();
    if (specs + folders === 0) return;
    platform.log(
      `deleted what nothing uses: specs, ${specs}; folders of the store, ${folders}`,
    );
  } catch (error) {
    platform.log(`what nothing uses is not deleted: ${messageOf(error)}`);
  }
}

/** What this gateway uses of its own, which is staged for it. */
async function currentOf({helper, own, runtime}: UnusedDeps): Promise<Current> {
  const [digest, specs] = await Promise.all([helper.digest(), own.all()]);
  return {helper: digest, runtime, own: specs};
}

/** What is used: the rule of docs/fleet-gateway/index.md#the-store. */
async function usedOf(records: Records, current: Current): Promise<Used> {
  const declared = await records.specs.declared();
  const specs = [...current.own, ...declared];
  const helpers = [current.helper, ...(await records.boxes.helpers())];
  // Empty for a spec without one, which is no tree's digest.
  const packages = specs.map(spec => spec.package);
  const clients = specs.map(spec => spec.generated);
  return {
    specs: new Set(specs.map(({digest}) => digest)),
    trees: new Set([...helpers, current.runtime, ...packages, ...clients]),
  };
}
