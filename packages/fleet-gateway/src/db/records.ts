/**
 * The gateway's records in its database: each kind's store, all of them bound
 * to one handle, so that whoever has the records of a transaction reads and
 * writes in it.
 * @module @sleepymug/fleet-gateway/db/records
 */

import {ImageRecords} from '../images/records.ts';
import {InstallationRecords} from '../installation.ts';
import {SpecRecords} from '../services/records.ts';
import {TreeRecords} from '../trees.ts';
import type {Handle} from './schema.ts';

/** The stores of the gateway's records, bound to one handle. */
export class Records {
  readonly images: ImageRecords;
  readonly installation: InstallationRecords;
  readonly specs: SpecRecords;
  readonly trees: TreeRecords;

  constructor(handle: Handle) {
    this.images = new ImageRecords(handle);
    this.installation = new InstallationRecords(handle);
    this.specs = new SpecRecords(handle);
    this.trees = new TreeRecords(handle);
  }
}
