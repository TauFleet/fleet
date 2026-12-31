/**
 * The boxes the gateway made (docs/fleet-gateway/index.md), kept until each is
 * removed. Each has a record (./records.ts), a container, with the helper in it
 * while it runs (./managed.ts), and a socket of its own (./sockets.ts). As it
 * starts, it is given its services' clients (./contents.ts).
 *
 * A box is its maker's user's. It is reached by who manages it, holding its
 * `fleet:box/<id>` (../caps/caps.ts); for anyone else no such box is known.
 * @module @sleepymug/fleet-gateway/boxes/boxes
 */

import {create, type MessageInitShape} from '@bufbuild/protobuf';
import {timestampFromDate} from '@bufbuild/protobuf/wkt';
import {Code, ConnectError} from '@connectrpc/connect';
import {
  type Box,
  BoxSchema,
  type BoxState,
  type CallerSchema,
  type CreateBoxRequest,
} from '@sleepymug/fleet-protocol/gateway';
import type {AcceptedTunnel} from '@sleepymug/fleet-protocol/net';
import type {Caps} from '../caps/caps.ts';
import type {Space} from '../caps/spaces.ts';
import type {Database} from '../db/database.ts';
import {noBox} from '../failure.ts';
import {OWN_CAPS} from '../own/fleet.ts';
import type {OwnServices} from '../own/index.ts';
import type {Platform} from '../platform.ts';
import type {Principal} from '../users/principal.ts';
import {messageOf} from '../util/error.ts';
import {hashOf} from '../util/hash.ts';
import {compareText} from '../util/order.ts';
import {contentsOf, type Contents, type ContentsDeps} from './contents.ts';
import type {BoxDriver, DriverTerminal, TerminalSpec} from './driver.ts';
import {type BoxFactory, forgetBox} from './factory.ts';
import {helperLink} from './link.ts';
import {ManagedBox} from './managed.ts';
import type {BoxRecord} from './records.ts';
import type {BoxSockets, SocketServer} from './sockets.ts';
import {specsOf} from './specs.ts';
import {UnderWay} from './under-way.ts';

/**
 * What follows a box's state: told it at each change, and `removed` once it is
 * gone for good.
 */
export type BoxListener = (state: BoxState | 'removed') => void;

/** What the boxes are built on. */
export interface BoxesDeps {
  db: Database;
  driver: BoxDriver;
  platform: Platform;
  caps: Caps;
  /** The gateway's own services' specs. */
  own: OwnServices;
  sockets: BoxSockets;
  /** What makes a box, and records it. */
  factory: BoxFactory;
  /** What the boxes' trees are made from. */
  contents: ContentsDeps;
}

/** Labels that boxes are listed by. */
type Labels = Readonly<Record<string, string>>;

/** A box, as the gateway keeps it. */
interface Kept {
  readonly managed: ManagedBox;
  /** Its record, as it was made. */
  readonly record: BoxRecord;
}

/** The boxes, as the gateway's surface asks of them. */
export class Boxes {
  private readonly boxes = new Map<string, Kept>();
  private readonly listeners = new Map<string, Set<BoxListener>>();
  private readonly underWay = new UnderWay();

  private constructor(private readonly deps: BoxesDeps) {}

  /** The boxes there are records of. */
  static async open(deps: BoxesDeps): Promise<Boxes> {
    const boxes = new Boxes(deps);
    for (const record of await deps.db.records.boxes.list()) {
      boxes.keep(record);
    }
    return boxes;
  }

  /**
   * Settles once the boxes write nothing more to the database, if no more calls
   * come. The makings and the removals under way are waited for, and so is what
   * the boxes do unasked. A start is not: it may wait for a helper that never
   * comes.
   */
  async settled(): Promise<void> {
    await this.underWay.done();
    for (const {managed} of this.boxes.values()) {
      await managed.settled();
    }
  }

  // Made and removed.

  /** Make a box, stopped, as {@link BoxFactory.make} does. */
  async create(request: CreateBoxRequest, by: Principal): Promise<Box> {
    return await this.underWay.making(async making => {
      const record = await this.deps.factory.make(request, by, making);
      return await this.describe(this.keep(record));
    });
  }

  /**
   * Remove box `id`, which `by` must manage, or hold `fleet:boxes.admin` for.
   * The boxes made for it, and for
   * those, on down, are removed first, the last made first.
   */
  async remove(id: string, by: Principal): Promise<void> {
    await this.toEnd(id, by);
    await this.underWay.removing(id, async () => {
      for (const made of await this.deps.db.records.boxes.madeUnder(id)) {
        await this.removeAlone(made);
      }
      await this.removeAlone(id);
    });
  }

  /** Remove box `id`, its container first, unless it is gone already. */
  private async removeAlone(id: string): Promise<void> {
    const kept = this.boxes.get(id);
    if (kept === undefined) return;
    await kept.managed.remove(async () => {
      await forgetBox(this.deps.db, id);
      this.boxes.delete(id);
      await this.deps.sockets.close(id);
    });
    this.deps.platform.log(`removed ${id}`);
    for (const listener of this.listeners.get(id) ?? []) {
      listener('removed');
    }
    this.listeners.delete(id);
  }

  // Reached.

  /**
   * Every box `by` manages, oldest first, or those whose labels hold each of
   * `labels`.
   */
  async list(labels: Labels, by: Principal): Promise<Box[]> {
    const {caps} = this.deps;
    const managed = await caps.managedBy(by);
    const calls = await caps.callsOfBoxes(by.user);
    return this.labelled(labels)
      .filter(({record}) => managed.has(record.id))
      .map(kept => boxMessage(kept, calls.get(kept.record.id) ?? []));
  }

  /**
   * Every user's boxes, as {@link list} lists one's own, for `by`, who must
   * hold `fleet:boxes.admin`; each without its environment, which may hold its
   * user's secrets.
   */
  async listAll(labels: Labels, by: Principal): Promise<Box[]> {
    const {caps} = this.deps;
    await caps.need(by, OWN_CAPS.boxes, "listing every user's boxes");
    const kept = this.labelled(labels);
    const owners = new Set(kept.map(({record}) => record.owner));
    const calls = new Map<string, Space[]>();
    for (const owner of owners) {
      for (const [box, called] of await caps.callsOfBoxes(owner)) {
        calls.set(box, called);
      }
    }
    return kept.map(each => {
      const box = boxMessage(each, calls.get(each.record.id) ?? []);
      box.env = {};
      return box;
    });
  }

  /** The boxes whose labels hold each of `labels`, oldest first. */
  private labelled(labels: Labels): Kept[] {
    const asked = Object.entries(labels);
    return [...this.boxes.values()]
      .filter(({record}) =>
        asked.every(([key, value]) => record.labels[key] === value),
      )
      .sort((a, b) => compareText(a.record.createdAt, b.record.createdAt));
  }

  /** Box `id`, which `by` must manage. */
  async get(id: string, by: Principal): Promise<Box> {
    return await this.describe(await this.reached(id, by));
  }

  /** Box `id`, its container and its helper, which `by` must manage. */
  async managed(id: string, by: Principal): Promise<ManagedBox> {
    const {managed} = await this.reached(id, by);
    return managed;
  }

  /**
   * Stop box `id`, which `by` must manage, or hold `fleet:boxes.admin` for.
   */
  async stop(id: string, by: Principal): Promise<void> {
    const {managed} = await this.toEnd(id, by);
    await managed.stop();
  }

  /** Run a terminal in box `id`, which `by` must manage, and is started. */
  async terminal(
    id: string,
    by: Principal,
    spec: TerminalSpec,
  ): Promise<DriverTerminal> {
    const managed = await this.managed(id, by);
    managed.started();
    try {
      return await this.deps.driver.terminal(id, spec);
    } catch (error) {
      throw new ConnectError(messageOf(error), Code.FailedPrecondition);
    }
  }

  /**
   * Follow the state of box `id`, which `by` must manage. `listener` is told it
   * now and at each change, until the box is removed, or the function returned
   * is called.
   */
  async watch(
    id: string,
    by: Principal,
    listener: BoxListener,
  ): Promise<() => void> {
    const {managed} = await this.reached(id, by);
    const listeners = this.listeners.get(id) ?? new Set();
    this.listeners.set(id, listeners);
    listeners.add(listener);
    listener(managed.state);
    return () => {
      listeners.delete(listener);
    };
  }

  /** Box `id`, refused as a box not known unless `by` manages it. */
  private async reached(id: string, by: Principal): Promise<Kept> {
    await this.deps.caps.needManages(by, {user: by.user, box: id});
    return this.find(id);
  }

  /**
   * Box `id`, for `by` to stop or remove: one it manages, or, holding
   * `fleet:boxes.admin`, any.
   */
  private async toEnd(id: string, by: Principal): Promise<Kept> {
    const isAdmin = await this.deps.caps.holds(by, OWN_CAPS.boxes);
    return isAdmin ? this.find(id) : await this.reached(id, by);
  }

  private find(id: string): Kept {
    const kept = this.boxes.get(id);
    if (kept === undefined) throw noBox(id);
    return kept;
  }

  /** A box, as the API says it. */
  private async describe(kept: Kept): Promise<Box> {
    const {id, owner} = kept.record;
    const calls = await this.deps.caps.callsOf({user: owner, box: id});
    return boxMessage(kept, calls);
  }

  // Calling.

  /** The principal of a call on box `id`'s own socket: the box. */
  principalOf(id: string): Principal {
    return {user: this.find(id).record.owner, box: id};
  }

  /** What a service is told of `by`, who calls it: a client, or a box. */
  callerOf(by: Principal): MessageInitShape<typeof CallerSchema>['from'] {
    if (by.box === undefined) {
      return {case: 'client', value: {user: by.user}};
    }
    const {id, labels, owner, parents} = this.find(by.box).record;
    return {
      case: 'box',
      value: {id, labels: {...labels}, owner, parents: [...parents]},
    };
  }

  /**
   * Serve each box's own socket through `server`: those of the boxes there are,
   * and of each box made later, until the function returned is called.
   */
  async serveSockets(server: SocketServer): Promise<() => void> {
    const {sockets, platform} = this.deps;
    sockets.serveBy(server);
    for (const id of this.boxes.keys()) {
      await sockets.open(id).catch((error: unknown) => {
        platform.log(`cannot serve the socket of ${id}: ${messageOf(error)}`);
      });
    }
    return () => {
      sockets.serveBy(undefined);
    };
  }

  /** The box whose token `token` is, by its id; none for a token of none. */
  async withToken(token: string): Promise<string | undefined> {
    if (token === '') return undefined;
    return await this.deps.db.records.boxes.withTokenHash(hashOf(token));
  }

  /** The helper of box `id` has dialed in. */
  attachHelper(id: string, tunnel: AcceptedTunnel): void {
    this.find(id).managed.attach(helperLink(tunnel));
  }

  // Kept.

  private keep(record: BoxRecord): Kept {
    const {id} = record;
    const {db, driver, platform} = this.deps;
    const managed = new ManagedBox({
      id,
      driver,
      platform,
      contents: () => this.contentsOf(record),
      installed: record.installedTree,
      keepInstalled: tree => db.records.boxes.setInstalledTree(id, tree),
      onState: state => {
        for (const listener of this.listeners.get(id) ?? []) {
          listener(state);
        }
      },
    });
    const kept: Kept = {managed, record};
    this.boxes.set(id, kept);
    return kept;
  }

  /**
   * A box's tree, as it starts: the clients of the services whose `call` it
   * holds then, each as registered now, or last.
   */
  private async contentsOf(record: BoxRecord): Promise<Contents> {
    const {db, caps, own, contents} = this.deps;
    const calls = await caps.callsOf({user: record.owner, box: record.id});
    const specs = await specsOf(db.records, calls, await own.all());
    const image = {
      name: record.image,
      ref: record.imageRef,
      description: record.imageDescription,
      node: record.node,
      nodeVersion: record.nodeVersion,
    };
    return await contentsOf(specs, {image, mounts: record.mounts}, contents);
  }
}

/** A box, as the API says it. It holds the `call` of the services `calls`. */
function boxMessage({managed, record}: Kept, calls: readonly Space[]): Box {
  return create(BoxSchema, {
    id: record.id,
    image: record.image,
    labels: record.labels,
    env: record.env,
    services: calls.map(({service}) => service).sort(),
    createdAt: timestampFromDate(new Date(record.createdAt)),
    state: managed.state,
    owner: record.owner,
    parent: record.parents[0] ?? '',
    mounts: record.mounts,
  });
}
