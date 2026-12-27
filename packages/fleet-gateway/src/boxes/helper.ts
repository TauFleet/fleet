/**
 * The helper's package, fleet-box, as it is installed beside the gateway. It is
 * staged in the store, for the boxes' platform, and each box is given a copy as
 * it is made.
 * @module @sleepymug/fleet-gateway/boxes/helper
 */

import {createRequire} from 'node:module';
import {dirname} from 'node:path';
import {stagePackage} from '@sleepymug/fleet-protocol/pack';
import type {Store} from '../store/store.ts';
import type {BoxDriver} from './driver.ts';

const HELPER_PACKAGE = dirname(
  createRequire(import.meta.url).resolve('@sleepymug/fleet-box/package.json'),
);

/** The helper, staged once, as first needed. */
export class Helper {
  private staged: Promise<string> | undefined;

  constructor(
    private readonly store: Store,
    private readonly driver: Pick<BoxDriver, 'platform'>,
  ) {}

  /** The digest of its tree in the store. */
  digest(): Promise<string> {
    this.staged ??= this.stage().catch((error: unknown) => {
      this.staged = undefined;
      throw error;
    });
    return this.staged;
  }

  private async stage(): Promise<string> {
    const {arch} = await this.driver.platform();
    return await this.store.make(dir =>
      stagePackage(HELPER_PACKAGE, dir, arch),
    );
  }
}
