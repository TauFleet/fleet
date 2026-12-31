/**
 * The gateway's records in its database: each kind's store, all of them bound
 * to one handle, so that whoever has the records of a transaction reads and
 * writes in it.
 * @module @sleepymug/fleet-gateway/db/records
 */

import {BoxRecords} from '../boxes/records.ts';
import {CapRecords} from '../caps/cap-records.ts';
import {SpaceRecords} from '../caps/space-records.ts';
import {ImageRecords} from '../images/records.ts';
import {InstallationRecords} from '../installation/records.ts';
import {UsageRecords} from '../models/records.ts';
import {SpecRecords} from '../services/records.ts';
import {PasswordRecords, SessionRecords} from '../sessions/records.ts';
import {TreeRecords} from '../store/records.ts';
import {TokenRecords, UserRecords} from '../users/records.ts';
import {VolumeRecords} from '../volumes/records.ts';
import type {Handle} from './schema.ts';

/** The stores of the gateway's records, bound to one handle. */
export class Records {
  readonly boxes: BoxRecords;
  readonly caps: CapRecords;
  readonly images: ImageRecords;
  readonly installation: InstallationRecords;
  readonly passwords: PasswordRecords;
  readonly sessions: SessionRecords;
  readonly spaces: SpaceRecords;
  readonly specs: SpecRecords;
  readonly tokens: TokenRecords;
  readonly trees: TreeRecords;
  readonly usage: UsageRecords;
  readonly users: UserRecords;
  readonly volumes: VolumeRecords;

  constructor(handle: Handle) {
    this.boxes = new BoxRecords(handle);
    this.caps = new CapRecords(handle);
    this.images = new ImageRecords(handle);
    this.installation = new InstallationRecords(handle);
    this.passwords = new PasswordRecords(handle);
    this.sessions = new SessionRecords(handle);
    this.spaces = new SpaceRecords(handle);
    this.specs = new SpecRecords(handle);
    this.tokens = new TokenRecords(handle);
    this.trees = new TreeRecords(handle);
    this.usage = new UsageRecords(handle);
    this.users = new UserRecords(handle);
    this.volumes = new VolumeRecords(handle);
  }
}
