/**
 * The volumes the gateway made (docs/fleet-gateway/volumes.md), kept until each
 * is removed, whatever becomes of the boxes that mount them. A volume is its
 * maker's user's. It is reached by who holds its `fleet:volume/<id>`
 * (../caps/caps.ts); for anyone else no such volume is known.
 *
 * A volume is removed only while no box there is mounts it, whether the box
 * runs or not. A box's mounts are recorded with it, before its container is
 * made, and go with its record, after its container has. So what the database
 * says of the mounts holds of the containers, and the volume is refused by it.
 * @module @sleepymug/fleet-gateway/volumes/volumes
 */

import {posix} from 'node:path';
import {create} from '@bufbuild/protobuf';
import {timestampFromDate} from '@bufbuild/protobuf/wkt';
import {Code, ConnectError} from '@connectrpc/connect';
import {
  type Mount,
  type Volume,
  VolumeSchema,
} from '@sleepymug/fleet-protocol/gateway';
import {BOX_LAYOUT} from '@sleepymug/fleet-protocol/layout';
import type {Caps} from '../caps/caps.ts';
import {dropVolumeCap, grantVolume} from '../caps/granting.ts';
import {volumeCap} from '../caps/names.ts';
import type {Database} from '../db/database.ts';
import type {Records} from '../db/records.ts';
import {noVolume, volumeInUse} from '../failure.ts';
import {OWN_CAPS} from '../own/fleet.ts';
import type {Platform} from '../platform.ts';
import {needUser} from '../users/present.ts';
import type {Principal} from '../users/principal.ts';
import {messageOf} from '../util/error.ts';
import {Queue} from '../util/queue.ts';
import type {VolumeDriver, VolumeMount} from './driver.ts';
import type {VolumeRecord} from './records.ts';

/** What the volumes are built on. */
export interface VolumesDeps {
  db: Database;
  driver: VolumeDriver;
  platform: Platform;
  caps: Caps;
}

/** Labels that volumes are listed by. */
type Labels = Readonly<Record<string, string>>;

/** The volumes, as the gateway's surface, and the making of a box, ask. */
export class Volumes {
  /** The makings and the removals, one after another. */
  private readonly queue = new Queue();
  /** The volume being removed, by its id, which no box may mount any more. */
  private going: string | undefined;

  constructor(private readonly deps: VolumesDeps) {}

  /**
   * Settles once the makings and the removals under way are done, and with
   * them what they write to the database.
   */
  async settled(): Promise<void> {
    await this.queue.run(async () => {});
  }

  // Made and removed.

  /**
   * Make a volume, empty, of `by`'s user's, whose cap `by`'s line is granted.
   * Its record is written first, so that a gateway that dies on the way leaves
   * a record without a volume, and never a volume that no record knows.
   */
  async create(labels: Labels, by: Principal): Promise<Volume> {
    const {db, driver, platform} = this.deps;
    const record: VolumeRecord = {
      id: `vol-${platform.newId()}`,
      owner: by.user,
      labels: {...labels},
      createdAt: platform.now().toISOString(),
    };
    const {id} = record;
    await this.queue.run(async () => {
      await db.transaction(async records => {
        await needUser(records, by.user);
        await records.volumes.add(record);
        await grantVolume(records, id, by);
      });
      try {
        await driver.create({id, labels: record.labels});
      } catch (error) {
        await driver.remove(id).catch(() => {});
        await this.forget(id);
        throw error;
      }
    });
    platform.log(`created ${id} for ${by.user}`);
    return volumeMessage(record, []);
  }

  /**
   * Remove volume `id`, with what is in it, which `by` must hold, or hold
   * `fleet:volumes.admin` for. It is refused while a box there is mounts it.
   */
  async remove(id: string, by: Principal): Promise<void> {
    const {caps} = this.deps;
    if (!(await caps.holds(by, OWN_CAPS.volumes))) await this.needHeld(by, id);
    await this.queue.run(async () => {
      this.going = id;
      try {
        await this.removeUnmounted(id);
      } finally {
        this.going = undefined;
      }
    });
    this.deps.platform.log(`removed ${id}`);
  }

  /** Remove volume `id`, which no box mounts from now on, if none does. */
  private async removeUnmounted(id: string): Promise<void> {
    const {db, driver} = this.deps;
    const boxes = await db.transaction(async records => {
      await needThere(records, id);
      return await records.volumes.mountedBy(id);
    });
    if (boxes.length > 0) throw volumeInUse(id, boxes);
    try {
      await driver.remove(id);
    } catch (error) {
      // As when a container that is not a box's mounts it.
      throw new ConnectError(messageOf(error), Code.FailedPrecondition);
    }
    await this.forget(id);
  }

  /** Delete volume `id`'s record, and the cap that is held of it. */
  private async forget(id: string): Promise<void> {
    await this.deps.db.transaction(async records => {
      await records.volumes.delete(id);
      await dropVolumeCap(records, id);
    });
  }

  // Reached.

  /**
   * Every volume `by` holds, oldest first, or those whose labels hold each of
   * `labels`.
   */
  async list(labels: Labels, by: Principal): Promise<Volume[]> {
    const held = await this.deps.caps.volumesHeldBy(by);
    const volumes = await this.labelled(labels);
    return volumes.filter(({id}) => held.has(id));
  }

  /**
   * Every user's volumes, as {@link list} lists one's own, for `by`, who must
   * hold `fleet:volumes.admin`.
   */
  async listAll(labels: Labels, by: Principal): Promise<Volume[]> {
    const what = "listing every user's volumes";
    await this.deps.caps.need(by, OWN_CAPS.volumes, what);
    return await this.labelled(labels);
  }

  /** The volumes whose labels hold each of `labels`, oldest first. */
  private async labelled(labels: Labels): Promise<Volume[]> {
    const {volumes} = this.deps.db.records;
    const asked = Object.entries(labels);
    const boxes = await volumes.boxesByVolume();
    const records = await volumes.list();
    return records
      .filter(record =>
        asked.every(([key, value]) => record.labels[key] === value),
      )
      .map(record => volumeMessage(record, boxes.get(record.id) ?? []));
  }

  /** Volume `id`, which `by` must hold. */
  async get(id: string, by: Principal): Promise<Volume> {
    await this.needHeld(by, id);
    const {records} = this.deps.db;
    const record = await needThere(records, id);
    return volumeMessage(record, await records.volumes.mountedBy(id));
  }

  /** Refuse, as a volume not known, unless `by` holds volume `id`. */
  private async needHeld(
    by: Principal,
    id: string,
    records: Records = this.deps.db.records,
  ): Promise<void> {
    const isHeld = await this.deps.caps.holds(by, volumeCap(id), records);
    if (!isHeld) throw noVolume(id);
  }

  // Mounted, as a box is made.

  /**
   * The mounts a box is asked to be made with, each checked, in the transaction
   * that records the box, whose records are `records`. `by`, who makes the box,
   * and `maker`, whom it is made for, must both hold each volume, as they must
   * a cap it is granted.
   */
  async mountable(
    records: Records,
    asked: readonly Mount[],
    by: Principal,
    maker: Principal,
  ): Promise<VolumeMount[]> {
    const mounts = mountsOf(asked);
    for (const {volume} of mounts) {
      await this.needHeld(by, volume, records);
      await this.needHeld(maker, volume, records);
      if (volume === this.going) throw noVolume(volume);
    }
    return mounts;
  }

  /**
   * Refuse mounts of a volume that the backend has no more, as when it was
   * removed by other means: Docker would make it again, empty.
   */
  async needInBackend(mounts: readonly VolumeMount[]): Promise<void> {
    for (const {volume} of mounts) {
      if (await this.deps.driver.exists(volume)) continue;
      throw new ConnectError(
        `fleet: ${volume} is gone from the box backend, with what was in it; remove it, and make another`,
        Code.FailedPrecondition,
      );
    }
  }
}

/** The volume `id`, refused if it is not there. */
async function needThere(records: Records, id: string): Promise<VolumeRecord> {
  const record = await records.volumes.get(id);
  if (record === undefined) throw noVolume(id);
  return record;
}

/** Mounts, as asked for, each at a path of its own that a box can have. */
function mountsOf(asked: readonly Mount[]): VolumeMount[] {
  // The gateway mounts its own two folders in every box.
  const taken = new Set([BOX_LAYOUT.boxDir, BOX_LAYOUT.gatewayDir]);
  return asked.map(({volume, path, readOnly}) => {
    const at = pathOf(path);
    if (taken.has(at)) {
      throw new ConnectError(
        `fleet: a box has one mount at ${at}`,
        Code.InvalidArgument,
      );
    }
    taken.add(at);
    return {volume, path: at, readOnly};
  });
}

/** `path`, normalized, refused unless a volume can be mounted there. */
function pathOf(path: string): string {
  const at = posix.resolve('/', path);
  if (posix.isAbsolute(path) && at !== '/') return at;
  throw new ConnectError(
    `fleet: a volume is mounted at an absolute path, below /, not ${JSON.stringify(path)}`,
    Code.InvalidArgument,
  );
}

/** A volume, as the API says it, which `boxes` mount. */
function volumeMessage(record: VolumeRecord, boxes: string[]): Volume {
  return create(VolumeSchema, {
    id: record.id,
    labels: record.labels,
    createdAt: timestampFromDate(new Date(record.createdAt)),
    owner: record.owner,
    boxes,
  });
}
