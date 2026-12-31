/**
 * How a box is made (docs/fleet-gateway/index.md): it is recorded and granted
 * its caps, in one transaction, with the volumes it mounts; then its socket is
 * served; then its container is made. A gateway that dies between leaves a
 * record with no container, a box gone, and never a container that no record
 * knows. If the container cannot be made, the box is forgotten.
 * @module @sleepymug/fleet-gateway/boxes/factory
 */

import type {CreateBoxRequest} from '@sleepymug/fleet-protocol/gateway';
import type {Caps} from '../caps/caps.ts';
import {dropBoxCap} from '../caps/granting.ts';
import type {Database} from '../db/database.ts';
import type {Records} from '../db/records.ts';
import {noBox} from '../failure.ts';
import type {Images} from '../images/images.ts';
import type {ImageRecord} from '../images/records.ts';
import type {OwnServices} from '../own/index.ts';
import type {Platform} from '../platform.ts';
import type {Spec} from '../services/records.ts';
import type {Store} from '../store/store.ts';
import {needUser} from '../users/present.ts';
import type {Principal} from '../users/principal.ts';
import {hashOf} from '../util/hash.ts';
import type {VolumeMount} from '../volumes/driver.ts';
import type {Volumes} from '../volumes/volumes.ts';
import type {BoxDriver, ContainerSpec} from './driver.ts';
import type {Helper} from './helper.ts';
import type {BoxRecord} from './records.ts';
import type {BoxSockets} from './sockets.ts';
import {specsOf} from './specs.ts';
import type {Making} from './under-way.ts';

/** What boxes are made with. */
export interface BoxFactoryDeps {
  db: Database;
  driver: BoxDriver;
  platform: Platform;
  store: Store;
  images: Images;
  volumes: Volumes;
  caps: Caps;
  /** The gateway's own services' specs. */
  own: OwnServices;
  helper: Helper;
  sockets: BoxSockets;
}

/** What a box is made of, gathered before it is recorded. */
interface Parts {
  readonly image: ImageRecord;
  /** The digest of the helper. */
  readonly helper: string;
  /** The gateway's own services' specs, staged. */
  readonly own: readonly Spec[];
  /** The box's token. Its record has the hash alone. */
  readonly token: string;
}

/** Where a box is among the others, and the volumes it mounts. */
interface Place {
  /** Its lineage. */
  readonly parents: string[];
  readonly mounts: VolumeMount[];
}

/** Makes boxes. */
export class BoxFactory {
  constructor(private readonly deps: BoxFactoryDeps) {}

  /**
   * Make a box, stopped, as `by` asks. It is owned by `by`'s user. Its maker is
   * the box the request names, which `by` must manage; else `by`'s own box, for
   * a box's program; else `by`'s user.
   */
  async make(
    request: CreateBoxRequest,
    by: Principal,
    making: Making,
  ): Promise<BoxRecord> {
    const {db, driver, images, helper, own, platform, sockets, volumes} =
      this.deps;
    const parts: Parts = {
      image: await images.resolve(request.image),
      helper: await helper.digest(),
      own: await own.all(),
      token: platform.newToken(),
    };
    const record = await db.transaction(async records => {
      const lineage = await this.lineageFor(records, request.maker, by);
      making.setLineage(lineage);
      const maker: Principal = {user: by.user, box: lineage[0]};
      const {mounts: asked} = request;
      const mounts = await volumes.mountable(records, asked, by, maker);
      const place: Place = {parents: lineage, mounts};
      return await this.record(records, request, by, place, parts);
    });
    const {id} = record;
    try {
      await volumes.needInBackend(record.mounts);
      // The container mounts the folder of the socket.
      await sockets.open(id);
      await driver.create(this.containerOf(record, parts.token));
    } catch (error) {
      await driver.remove(id).catch(() => {});
      await sockets.close(id).catch(() => {});
      await forgetBox(db, id);
      throw error;
    }
    platform.log(createdLine(record));
    return record;
  }

  /**
   * The lineage of a box that `by` makes: the box it is made for, then that
   * box's own lineage. It is made for the box `maker` names, else for `by`'s
   * own box. With neither, it is made for its user, and has none.
   */
  private async lineageFor(
    records: Records,
    maker: string,
    by: Principal,
  ): Promise<string[]> {
    const id = maker === '' ? by.box : maker;
    if (id === undefined) return [];
    if (maker !== '') {
      const box = {user: by.user, box: maker};
      await this.deps.caps.needManages(by, box, records);
    }
    const box = await records.boxes.get(id);
    if (box === undefined) throw noBox(id);
    return [id, ...box.parents];
  }

  /**
   * Record a box, grant it its caps, and work out its environment. The record
   * goes first, since a grant refers to it. The environment goes last, since it
   * is that of the services whose `call` was granted, with the request's own
   * over it.
   */
  private async record(
    records: Records,
    request: CreateBoxRequest,
    by: Principal,
    {parents, mounts}: Place,
    {image, helper, own, token}: Parts,
  ): Promise<BoxRecord> {
    const {platform, caps} = this.deps;
    await needUser(records, by.user);
    const box: BoxRecord = {
      id: `box-${platform.newId()}`,
      image: image.name,
      imageId: image.id,
      imageRef: image.ref,
      imageDescription: image.description,
      node: image.node,
      nodeVersion: image.nodeVersion,
      helper,
      labels: {...request.labels},
      env: {},
      tokenHash: hashOf(token),
      createdAt: platform.now().toISOString(),
      owner: by.user,
      parents,
      mounts,
    };
    await records.boxes.add(box);
    await caps.grantBox(records, box, by, request);
    const calls = await caps.callsOf({user: box.owner, box: box.id}, records);
    for (const spec of await specsOf(records, calls, own)) {
      Object.assign(box.env, spec.env);
    }
    Object.assign(box.env, request.env);
    await records.boxes.setEnv(box.id, box.env);
    return box;
  }

  /** What a box's container is made with; `token` is the box's. */
  private containerOf(record: BoxRecord, token: string): ContainerSpec {
    return {
      id: record.id,
      image: record.imageId,
      node: record.node,
      helper: this.deps.store.path(record.helper),
      socketDir: this.deps.sockets.folder(record.id),
      env: record.env,
      labels: record.labels,
      mounts: record.mounts,
      token,
    };
  }
}

/**
 * Delete box `id`'s record, with what it holds, and the cap that manages it.
 */
export async function forgetBox(db: Database, id: string): Promise<void> {
  await db.transaction(async records => {
    await records.boxes.delete(id);
    await dropBoxCap(records, id);
  });
}

/** What the log says of a box made. */
function createdLine({id, owner, parents, labels}: BoxRecord): string {
  const [maker] = parents;
  const made = maker === undefined ? '' : `, made for ${maker}`;
  const labelled = Object.entries(labels)
    .map(([key, value]) => ` ${key}=${value}`)
    .join('');
  return `created ${id} for ${owner}${made}${labelled}`;
}
