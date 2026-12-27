/**
 * The gateway (docs/fleet-gateway/index.md), put together from what it is
 * given: the boxes it made (./boxes/), each a container through its driver with
 * fleet's helper in it while it runs, kept until they are removed, and
 * running from their start until they are stopped, as their creators ask;
 * the images they run (./images/), each admitted by a name once it passes
 * the compatibility check, the helper, staged here, copied into each box;
 * the services (./services/), each a
 * spec staged and a server's tunnel naming it, whose clients and packages
 * it puts in the boxes holding their `call`; its own services (./own/), `tau`,
 * which calls the agents of the services that are tau backends, with tau's
 * router, and `fleet`, its API, for a box's programs; and the models it
 * calls for its users, with pi-ai (./models/), and the credentials it calls
 * them with; and the caps (./caps/), what each holder may do, a user or one
 * of its boxes, each cap a service's, its own among them. Each box is its
 * maker's user's, and each call is a user's, as the surface found it
 * (./auth/principal.ts), a client's or one of its boxes', which does what its
 * caps let it, of what is its user's alone; a service is public, or a user's
 * private one. Its records are in its database (./db/), which it has open from
 * its opening until it is closed. It knows nothing else of what its services
 * do: a box is its id, its labels, its owner, its caps and the services whose
 * clients it has; a service is its name, its schema, its classes of caps and
 * its server. Its HTTP/2 surface is ./http/; this is what that surface asks
 * of it.
 * @module @sleepymug/fleet-gateway/gateway
 */

import {mkdir, rm} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {dirname, join} from 'node:path';
import {create} from '@bufbuild/protobuf';
import {timestampFromDate} from '@bufbuild/protobuf/wkt';
import {Code, ConnectError} from '@connectrpc/connect';
import {runtimeRoots} from './codegen/index.ts';
import type {BoxState} from '@sleepymug/fleet-protocol/gateway';
import {
  type Box,
  BoxSchema,
  type CreateBoxRequest,
  type Service,
  ServiceSchema,
  type StageServiceRequest,
} from '@sleepymug/fleet-protocol/gateway';
import {BOX_SOCKET} from '@sleepymug/fleet-protocol/layout';
import {
  CALL_CAP,
  type CapName,
  encodeCaller,
  FLEET_SERVICE,
  SERVICE_ID,
} from '@sleepymug/fleet-protocol/wire';
import {stageModules, stagePackage} from '@sleepymug/fleet-protocol/pack';
import type {AcceptedTunnel} from '@sleepymug/fleet-protocol/net';
import {type Backend, isTauBackend} from '@sleepymug/tau/rpc';
import {FLEET_TAU_SERVICE as TAU_SERVICE} from '@sleepymug/tau/fleet';
import {Caps, type Space} from './caps/caps.ts';
import {isOwn, OwnServices} from './own/index.ts';
import {FLEET_CAPS} from './own/fleet.ts';
import {TAU_CAPS, tauFor, type TauUpstream} from './own/tau.ts';
import type {Principal} from './auth/principal.ts';
import {contentsOf, type Contents} from './boxes/contents.ts';
import type {
  BoxDriver,
  ContainerSpec,
  DriverTerminal,
  TerminalSpec,
} from './boxes/driver.ts';
import {helperLink} from './boxes/link.ts';
import {ManagedBox} from './boxes/managed.ts';
import {byCreation, Registry, type BoxRecord} from './boxes/registry.ts';
import {
  nameTaken,
  noBox,
  noPackage,
  noService,
  unknownSpec,
} from './failure.ts';
import {Database} from './db/database.ts';
import type {FleetPaths} from './home.ts';
import {Images} from './images/images.ts';
import {GatewayModels, type ModelsOptions} from './models/models.ts';
import {installationOf, type Installation} from './installation.ts';
import type {Platform} from './platform.ts';
import {Registrations, type Registration} from './services/registrations.ts';
import {Specs, type Spec} from './services/specs.ts';
import {capClasses} from './own/caps.ts';
import {Store} from './store.ts';
import {messageOf} from './util/error.ts';
import {hashOf} from './util/hash.ts';
import {compareText} from './util/order.ts';

/** What the gateway is built on. */
export interface GatewayDeps {
  paths: FleetPaths;
  driver: BoxDriver;
  platform: Platform;
  /**
   * The gateway's own image, as the box backend names it, admitted as
   * `default`, which a box made without one runs.
   */
  image: string;
  /**
   * Its models beyond pi-ai's own: the custom providers and the lanes its
   * config says, and the environment whose credentials are public.
   */
  models?: ModelsOptions;
}

/** fleet-box, the helper's package, as it is installed beside this one. */
const HELPER_PACKAGE = dirname(
  createRequire(import.meta.url).resolve('@sleepymug/fleet-box/package.json'),
);

/**
 * What serves each box's own socket, on which the box's programs call its
 * services: the gateway's HTTP/2 surface.
 */
export interface BoxSockets {
  /** Serve box `id`'s socket at `path`, in a folder that is there. */
  open(id: string, path: string): Promise<void>;
  /** Stop serving box `id`'s socket. */
  close(id: string): Promise<void>;
}

/**
 * What follows a box's state: told it at each change, and `removed` once it is
 * gone for good.
 */
export type BoxListener = (state: BoxState | 'removed') => void;

/** What a gateway finds in its home as it opens. */
interface Found {
  readonly db: Database;
  readonly store: Store;
  readonly installation: Installation;
  /** What the services' clients import, staged in the store, by its digest. */
  readonly runtime: string;
  readonly caps: Awaited<ReturnType<typeof Caps.read>>;
  readonly boxes: readonly BoxRecord[];
}

/** A box, as the gateway keeps it. */
interface Kept {
  readonly managed: ManagedBox;
  record: BoxRecord;
}

/** The gateway's own singular `fleet` caps it checks, by what each is for. */
type OwnCap = 'call' | 'images' | 'publicServices' | 'publicCredentials';

const FLEET: Readonly<Record<OwnCap, CapName>> = {
  call: {service: FLEET_SERVICE, class: CALL_CAP},
  images: {service: FLEET_SERVICE, class: 'images.admin'},
  publicServices: {service: FLEET_SERVICE, class: 'services.public'},
  publicCredentials: {service: FLEET_SERVICE, class: 'credentials.public'},
};

/** The caps of the gateway's own services, `fleet` and `tau`. */
const OWN_SPACES: ReadonlyMap<string, Space> = new Map([
  [FLEET_SERVICE, {service: FLEET_SERVICE, classes: FLEET_CAPS}],
  [TAU_SERVICE, {service: TAU_SERVICE, classes: TAU_CAPS}],
]);

/** A box's `fleet:box/<id>`. */
function boxCap(id: string): CapName {
  return {service: FLEET_SERVICE, class: 'box', param: id};
}

/** A service's `call`. */
function callOf(service: string): CapName {
  return {service, class: CALL_CAP};
}

/** The caps of a service registered, as the caps know them. */
function spaceOf({
  spec,
  id,
  owner,
}: Pick<Registration, 'spec' | 'id' | 'owner'>): Space {
  return {
    service: spec.name,
    id,
    user: spec.public ? undefined : owner,
    server: owner,
    spec: spec.digest,
    classes: spec.caps,
  };
}

/** What the log says of a box made. */
function createdLine({id, owner, parents, labels}: BoxRecord): string {
  const made = parents === undefined ? '' : `, made for ${parents[0]}`;
  const labelled = Object.entries(labels)
    .map(([key, value]) => ` ${key}=${value}`)
    .join('');
  return `created ${id} for ${owner}${made}${labelled}`;
}

/** What the log says of a service registered. */
function registeredLine({spec, owner}: Registration): string {
  const kind = spec.public ? 'public' : 'private';
  return `registered the ${kind} service ${spec.name} of ${owner}, its spec ${spec.digest.slice(0, 12)}`;
}

/** What the log says of a service registered no longer. */
function goneLine({spec, owner}: Registration): string {
  return `the service ${spec.name} of ${owner} is gone`;
}

/** The gateway, as its HTTP/2 surface asks of it. */
export class FleetGateway {
  readonly store: Store;
  readonly specs: Specs;
  readonly registrations: Registrations;
  readonly images: Images;
  readonly models: GatewayModels;
  /** What each holder holds. */
  readonly caps: Caps;
  private readonly db: Database;
  private readonly runtime: string;
  private readonly registry: Registry;
  /** Its own image admitted as it opened, or said not to be, once settled. */
  private admitted: Promise<void> = Promise.resolve();
  /** The helper, staged in the store, by its digest. */
  private helper: Promise<string> | undefined;
  /** Its own services, `tau` and `fleet`. */
  private readonly own: OwnServices;
  /** What serves the boxes' own sockets, once the surface serves them. */
  private sockets: BoxSockets | undefined;
  private readonly boxes = new Map<string, Kept>();
  /** Each box's id, by the hash of its token. */
  private readonly tokens = new Map<string, string>();
  private readonly listeners = new Map<string, Set<BoxListener>>();

  private constructor(
    private readonly deps: GatewayDeps,
    {db, store, installation, runtime, caps, boxes}: Found,
  ) {
    this.db = db;
    this.store = store;
    this.runtime = runtime;
    this.caps = new Caps(
      {
        file: deps.paths.caps,
        resolve: (service, user) => {
          const own = OWN_SPACES.get(service);
          if (own !== undefined) return own;
          const registration = this.registrations.resolve(service, user);
          return registration === undefined ? undefined : spaceOf(registration);
        },
        served: (service, server) => {
          const registration =
            this.registrations.findPrivate(service, server) ??
            this.registrations.findPublic(service);
          return registration?.owner === server
            ? spaceOf(registration)
            : undefined;
        },
      },
      caps,
      boxes,
    );
    this.specs = new Specs(db, store);
    this.registry = new Registry(deps.paths.boxes);
    this.own = new OwnServices({
      specs: this.specs,
      store: this.store,
      arch: async () => {
        const {arch} = await deps.driver.platform();
        return arch;
      },
    });
    this.images = new Images({
      db,
      driver: deps.driver,
      platform: deps.platform,
      defaultRef: deps.image,
      helper: async () => this.store.path(await this.stagedHelper()),
    });
    this.registrations = new Registrations((registration, live) => {
      deps.platform.log(
        live ? registeredLine(registration) : goneLine(registration),
      );
    });
    this.models = new GatewayModels(
      deps.paths.models,
      installation.deviceId,
      deps.platform,
      deps.models ?? {},
      (service, user) =>
        this.registrations.findPrivate(service, user) !== undefined ||
        this.registrations.findPublic(service)?.owner === user,
    );
  }

  /**
   * A gateway in its home: the boxes its records name, and what its services'
   * clients import, staged.
   */
  static async open(deps: GatewayDeps): Promise<FleetGateway> {
    const {home, database} = deps.paths;
    await mkdir(home, {recursive: true, mode: 0o700});
    // First of all: a home whose database is another gateway's is left alone.
    const db = await Database.open(database);
    try {
      return await FleetGateway.on(db, deps);
    } catch (error) {
      await db.close();
      throw error;
    }
  }

  /** The gateway on its database, open. */
  private static async on(
    db: Database,
    deps: GatewayDeps,
  ): Promise<FleetGateway> {
    const {paths, platform} = deps;
    const store = new Store(paths.store, db, platform);
    const roots = await runtimeRoots();
    const boxes = await new Registry(paths.boxes).list();
    const gateway = new FleetGateway(deps, {
      db,
      store,
      installation: await installationOf(db),
      runtime: await store.make(dir => stageModules(roots, dir)),
      caps: await Caps.read(paths.caps),
      boxes,
    });
    for (const record of boxes) {
      gateway.keep(record);
    }
    for (const space of OWN_SPACES.values()) {
      await gateway.caps.declare(space);
    }
    gateway.admitted = gateway.admitDefault();
    return gateway;
  }

  /**
   * Admit its own image now, if it can be, so that a gateway whose own image is
   * not compatible says so as it starts; a box that needs it asks again.
   */
  private async admitDefault(): Promise<void> {
    try {
      await this.images.defaultImage();
    } catch (error) {
      this.deps.platform.log(
        `the image ${this.deps.image} is not admitted: ${messageOf(error)}`,
      );
    }
  }

  /**
   * Close the gateway, its surface closed first, so that nothing asks it
   * anything more: what it does on its own ends, then its database is closed,
   * and another gateway may open in its home. Its boxes run on.
   */
  async close(): Promise<void> {
    await this.admitted;
    for (const {managed} of this.boxes.values()) {
      await managed.settled();
    }
    await this.db.close();
  }

  // The boxes.

  /**
   * Make a box, stopped, owned by `by`'s user, for its maker: the box the
   * request names, which `by` manages, else `by`'s box, for a box's program,
   * else `by`'s user; its lineage the maker's and the maker. It is granted its
   * caps (./caps/caps.ts): each default its maker holds, of every service its
   * user reaches, those `grant` names, less those `revoke` does; and its
   * maker's line is granted its `fleet:box/<id>`. Its environment is that of
   * each service whose `call` it holds now, and its own.
   */
  async createBox(request: CreateBoxRequest, by: Principal): Promise<Box> {
    const parents = this.lineageFor(request.maker, by);
    const image = await this.images.resolve(request.image);
    const helper = await this.stagedHelper();
    const token = this.deps.platform.newToken();
    const id = `box-${this.deps.platform.newId()}`;
    await this.caps.made({id, owner: by.id, parents}, by, {
      grant: request.grant,
      revoke: request.revoke,
    });
    let record: BoxRecord;
    try {
      const env = await this.heldEnv({id: by.id, box: id});
      Object.assign(env, request.env);
      record = {
        id,
        image: image.name,
        imageId: image.id,
        imageRef: image.ref,
        imageDescription: image.description,
        node: image.node,
        nodeVersion: image.nodeVersion,
        helper,
        labels: {...request.labels},
        env,
        token: hashOf(token),
        createdAt: this.deps.platform.now().toISOString(),
        owner: by.id,
        parents,
      };
      // The record first, so a gateway that dies before the container is
      // made leaves a box gone, never a container nothing knows.
      await this.registry.put(record);
    } catch (error) {
      await this.caps.gone(id);
      throw error;
    }
    try {
      // Its socket served before its container is made, which mounts its
      // folder.
      await this.openSocket(id);
      await this.deps.driver.create(this.containerOf(record, token));
    } catch (error) {
      await this.deps.driver.remove(id).catch(() => {});
      await this.closeSocket(id).catch(() => {});
      await this.registry.delete(id);
      await this.caps.gone(id);
      throw error;
    }
    this.deps.platform.log(createdLine(record));
    return this.infoOf(this.keep(record));
  }

  /**
   * The lineage of a box `by` makes, for the box `maker`, if it names one: its
   * maker, then its maker's own; none for a box made for its user.
   */
  private lineageFor(maker: string, by: Principal): string[] | undefined {
    const from = this.makerOf(maker, by);
    return from === undefined ? undefined : [from.id, ...(from.parents ?? [])];
  }

  /** The box a box is made for, as {@link createBox} finds it. */
  private makerOf(maker: string, by: Principal): BoxRecord | undefined {
    if (maker !== '') return this.reached(maker, by).record;
    return by.box === undefined ? undefined : this.find(by.box).record;
  }

  /** The environment of the services whose `call` `holder` holds. */
  private async heldEnv(holder: Principal): Promise<Record<string, string>> {
    const env: Record<string, string> = {};
    for (const spec of await this.heldSpecs(holder)) {
      Object.assign(env, spec.env);
    }
    return env;
  }

  /** What a box's container is made with, `token` the box's. */
  private containerOf(record: BoxRecord, token: string): ContainerSpec {
    return {
      id: record.id,
      image: record.imageId,
      node: record.node,
      helper: this.store.path(record.helper),
      socketDir: this.socketDirOf(record.id),
      env: record.env,
      labels: record.labels,
      token,
    };
  }

  /**
   * The services whose `call` `holder` holds, registered now or before: the
   * gateway's own, then its user's private ones, then the public ones, each
   * by name, a command of a service's left out of a box's tree for one before
   * it that has it.
   */
  private heldOf(holder: Principal): string[] {
    return this.caps.callsOf(holder).map(({service}) => service);
  }

  /**
   * The specs of the services whose `call` `holder` holds, one not registered
   * now as it was registered last.
   */
  private async heldSpecs(holder: Principal): Promise<Spec[]> {
    const specs = await Promise.all(
      this.caps
        .callsOf(holder)
        .map(async ({service, spec}) =>
          spec === undefined
            ? await this.own.spec(service)
            : await this.specs.get(spec),
        ),
    );
    return specs.filter(spec => spec !== undefined);
  }

  /**
   * Every box `by` manages, holding its `fleet:box/<id>`, oldest first, or
   * those whose labels hold each of `labels`.
   */
  listBoxes(labels: Readonly<Record<string, string>>, by: Principal): Box[] {
    return [...this.boxes.values()]
      .filter(
        ({record}) =>
          this.caps.holds(by, boxCap(record.id)) &&
          Object.entries(labels).every(
            ([key, value]) => record.labels[key] === value,
          ),
      )
      .sort((a, b) => byCreation(a.record, b.record))
      .map(kept => this.infoOf(kept));
  }

  /** Box `id`, which `by` must reach. */
  getBox(id: string, by: Principal): Box {
    return this.infoOf(this.reached(id, by));
  }

  /** Box `id`, as the gateway keeps it, which `by` must reach. */
  boxFor(id: string, by: Principal): ManagedBox {
    return this.reached(id, by).managed;
  }

  /** Run a terminal in box `id`, which `by` must reach, and must be started. */
  async terminal(
    id: string,
    by: Principal,
    spec: TerminalSpec,
  ): Promise<DriverTerminal> {
    this.reached(id, by).managed.started();
    try {
      return await this.deps.driver.terminal(id, spec);
    } catch (error) {
      throw new ConnectError(messageOf(error), Code.FailedPrecondition);
    }
  }

  /** Who calls on box `id`'s own socket: the box, of its owner's. */
  principalOfBox(id: string): Principal {
    return {id: this.find(id).record.owner, box: id};
  }

  /**
   * Who a service is told calls, as `fleet-caller-bin` says it: a box, its
   * id, labels, owner and lineage, or a client, its user; and the caps it
   * holds of the service, `space`.
   */
  callerFor(by: Principal, space: Space): string {
    const caps = this.caps.heldOf(by, space);
    if (by.box === undefined) {
      return encodeCaller({
        from: {case: 'client', value: {user: by.id}},
        caps,
      });
    }
    const {record} = this.find(by.box);
    return encodeCaller({
      caps,
      from: {
        case: 'box',
        value: {
          id: record.id,
          labels: {...record.labels},
          owner: record.owner,
          parents: [...(record.parents ?? [])],
        },
      },
    });
  }

  /**
   * Remove box `id`, which `by` must reach, and, first, the boxes it made, and
   * theirs, on down, the last made first.
   */
  async removeBox(id: string, by: Principal): Promise<void> {
    const kept = this.reached(id, by);
    const made = [...this.boxes.values()]
      .filter(({record}) => record.parents?.includes(id) === true)
      .sort((a, b) => byCreation(b.record, a.record));
    for (const child of made) {
      // One removed meanwhile is gone already.
      if (this.boxes.get(child.record.id) === child) await this.remove(child);
    }
    await this.remove(kept);
  }

  /** Remove a box, its container, its socket, its record and its caps. */
  private async remove(kept: Kept): Promise<void> {
    const id = kept.record.id;
    await kept.managed.remove(async () => {
      await this.registry.delete(id);
      this.boxes.delete(id);
      this.tokens.delete(kept.record.token);
      await this.caps.gone(id);
      await this.closeSocket(id);
    });
    this.deps.platform.log(`removed ${id}`);
    for (const listener of this.listeners.get(id) ?? []) {
      listener('removed');
    }
    this.listeners.delete(id);
  }

  /**
   * Follow the state of box `id`, which `by` must reach: `listener` is told it
   * now and at each change, until the returned stop, or the box's removal.
   */
  watch(id: string, by: Principal, listener: BoxListener): () => void {
    const {managed} = this.reached(id, by);
    const listeners = this.listeners.get(id) ?? new Set();
    this.listeners.set(id, listeners);
    listeners.add(listener);
    listener(managed.state);
    return () => {
      listeners.delete(listener);
    };
  }

  /**
   * Serve each box's own socket through `sockets`, those of the boxes there
   * are now and of each box made from now on, until the returned stop.
   */
  async serveSockets(sockets: BoxSockets): Promise<() => void> {
    this.sockets = sockets;
    for (const id of this.boxes.keys()) {
      await this.openSocket(id).catch((error: unknown) => {
        this.deps.platform.log(
          `cannot serve the socket of ${id}: ${messageOf(error)}`,
        );
      });
    }
    return () => {
      if (this.sockets === sockets) this.sockets = undefined;
    };
  }

  /** The helper of a box has dialed in. */
  attachHelper(id: string, tunnel: AcceptedTunnel): void {
    this.find(id).managed.attach(helperLink(tunnel));
  }

  /** The box whose token `token` is; none for a token no box has. */
  boxOfToken(token: string): string | undefined {
    return token === '' ? undefined : this.tokens.get(hashOf(token));
  }

  // The services.

  /**
   * Stage a server's spec; `tau` and `fleet` are the gateway's own, which none
   * serves.
   */
  stage(request: StageServiceRequest): Promise<Spec> {
    if (isOwn(request.name)) throw ownService(request.name);
    return this.specs.stage(request);
  }

  /** Take in a package, which must have `digest`. */
  async upload(
    digest: string,
    archive: AsyncIterable<Uint8Array>,
  ): Promise<void> {
    if (await this.store.has(digest)) {
      // Read, so the uploader is not left waiting, and pass over.
      for await (const _ of archive) {
        /* the store has it */
      }
      return;
    }
    await this.store.receive(digest, archive);
  }

  /** The spec a tunnel names, checked as one a server may serve now. */
  async specForTunnel(name: string, digest: string): Promise<Spec> {
    if (isOwn(name)) throw ownService(name);
    const spec = await this.specs.get(digest);
    if (spec === undefined || spec.name !== name) throw unknownSpec(digest);
    if (spec.package !== '' && !(await this.store.has(spec.package))) {
      throw noPackage(spec.package);
    }
    return spec;
  }

  /**
   * The services registered now that `by` reaches: its own and the public, and
   * the gateway's own, `tau` and `fleet`, by name.
   */
  async services(by: Principal): Promise<Service[]> {
    const specs = [
      ...(await this.own.all()),
      ...this.registrations.resolved(by.id).map(({spec}) => spec),
    ].sort((a, b) => compareText(a.name, b.name));
    return await Promise.all(specs.map(spec => this.serviceOf(spec)));
  }

  /** A service, as the API says it. */
  private async serviceOf(spec: Spec): Promise<Service> {
    const commands = Object.keys(await this.specs.bin(spec)).sort();
    return create(ServiceSchema, {
      name: spec.name,
      description: spec.description,
      services: [...spec.services],
      commands: commands.map(name => ({
        name,
        description: spec.commands[name] ?? '',
      })),
      env: {...spec.env},
      spec: spec.digest,
      public: spec.public,
      caps: capClasses(spec.caps),
    });
  }

  /**
   * Forget the service `name`, not registered now, as `by` asks, a client,
   * with every cap of it held: its own private one by the name, else the
   * public one, which a holder of `fleet:services.public` forgets.
   */
  async forget(by: Principal, name: string): Promise<void> {
    if (by.box !== undefined) {
      throw new ConnectError(
        "fleet: a service is a client's to forget, as it is to serve, not a box's",
        Code.PermissionDenied,
      );
    }
    if (isOwn(name)) throw ownService(name);
    const mine = {service: name, user: by.id};
    const isMine = this.caps.knows(mine);
    if (!isMine && !this.caps.knows({service: name})) {
      throw noService(`no service ${name} is known`);
    }
    if (!isMine) {
      this.needOwn(by, 'publicServices', 'forgetting a public service');
    }
    const registration = isMine
      ? this.registrations.findPrivate(name, by.id)
      : this.registrations.findPublic(name);
    if (registration !== undefined) {
      throw new ConnectError(
        `fleet: ${name} is registered now; stop its server first`,
        Code.FailedPrecondition,
      );
    }
    await this.caps.forget(isMine ? mine : {service: name});
    const whose = isMine ? `${by.id}'s own` : 'public';
    this.deps.platform.log(`forgot ${name}, ${whose}`);
  }

  /**
   * The gateway's service `tau` for a call from `by`: its agents those of the
   * tau backends its user's names resolve to whose `call` it holds, each call
   * carried on as from the caller, told the caps it holds of the backend; one
   * not registered now, a backend by its spec then, is there still, away.
   */
  tauFor(by: Principal): Backend {
    this.caps.need(by, callOf(TAU_SERVICE), 'calling tau');
    return tauFor(async () => {
      const held = this.caps.callsOf(by);
      const backends = await Promise.all(
        held.map(service => this.tauBackend(service, by)),
      );
      return backends.filter(backend => backend !== undefined);
    });
  }

  /** The tau backend a service is for `by`, there or away; none if no such. */
  private async tauBackend(
    {service: name, spec: digest}: Space,
    by: Principal,
  ): Promise<TauUpstream | undefined> {
    const registration = this.registrations.resolve(name, by.id);
    const spec = registration?.spec ?? (await this.stagedSpec(digest));
    if (spec === undefined || !isTauBackend(spec.services)) return undefined;
    if (registration === undefined) return {name};
    const caller = this.callerFor(by, spaceOf(registration));
    return {name, there: {upstream: registration.upstream, caller}};
  }

  /** The spec staged of `digest`; none for no digest, or one not kept. */
  private async stagedSpec(
    digest: string | undefined,
  ): Promise<Spec | undefined> {
    return digest === undefined ? undefined : await this.specs.get(digest);
  }

  /**
   * Where a call to service `name` goes, from `by`, which must hold its
   * `call`: its user's own, else the public one; and who calls, as the
   * service is told.
   */
  serviceFor(
    name: string,
    by: Principal,
  ): {registration: Registration; caller: string} {
    const registration = this.registrations.resolve(name, by.id);
    if (registration === undefined) {
      throw noService(`no service ${name} is registered now`);
    }
    this.caps.need(by, callOf(name), `calling ${name}`);
    return {registration, caller: this.callerFor(by, spaceOf(registration))};
  }

  /** Refuse, unless `by` holds `fleet:<cap>`; `what` says what needs it. */
  needOwn(by: Principal, cap: OwnCap, what: string): void {
    this.caps.need(by, FLEET[cap], what);
  }

  /**
   * Register `spec`, of the service `id`, if its server gives one, served by
   * `owner`, for as long as the tunnel `accept` takes lasts, unless another
   * server of its user's serves the name now, and declare its caps.
   */
  async register(
    spec: Spec,
    id: string | undefined,
    owner: string,
    accept: () => AcceptedTunnel,
  ): Promise<Registration> {
    if (id !== undefined && !SERVICE_ID.test(id)) {
      throw new ConnectError(
        `fleet: ${JSON.stringify(id)} is no service's id: letters, digits, ., _ and -`,
        Code.InvalidArgument,
      );
    }
    if (this.registrations.taken(spec, owner)) throw nameTaken(spec.name);
    const tunnel = accept();
    const registration = this.registrations.register(spec, id, owner, tunnel);
    // Its caps are held from now on; their grants kept, as they are written.
    await this.caps.declare(spaceOf(registration)).catch((error: unknown) => {
      this.deps.platform.log(
        `could not keep the caps of ${spec.name}: ${messageOf(error)}`,
      );
      tunnel.close();
    });
    return registration;
  }

  /** The holder `holder` names, a box's of its owner's, which must be there. */
  holderOf(
    holder: {case: 'user' | 'box'; value: string} | {case: undefined},
    by: Principal,
  ): Principal {
    switch (holder.case) {
      case 'user':
        return {id: holder.value};
      case 'box':
        return {id: this.find(holder.value).record.owner, box: holder.value};
      default:
        return by;
    }
  }

  /**
   * The helper, fleet-box as installed here, staged for the boxes' platform, by
   * its digest.
   */
  private stagedHelper(): Promise<string> {
    this.helper ??= (async () => {
      const {arch} = await this.deps.driver.platform();
      return await this.store.make(dir =>
        stagePackage(HELPER_PACKAGE, dir, arch),
      );
    })().catch((error: unknown) => {
      this.helper = undefined;
      throw error;
    });
    return this.helper;
  }

  /** The host's folder of a box's own socket, which the box mounts. */
  private socketDirOf(id: string): string {
    return join(this.deps.paths.boxSockets, id);
  }

  /** Make a box's socket's folder, and serve its socket, if it is served. */
  private async openSocket(id: string): Promise<void> {
    const dir = this.socketDirOf(id);
    await mkdir(dir, {recursive: true, mode: 0o755});
    await this.sockets?.open(id, join(dir, BOX_SOCKET));
  }

  /** Stop serving a box's socket, and remove its folder. */
  private async closeSocket(id: string): Promise<void> {
    await this.sockets?.close(id);
    await rm(this.socketDirOf(id), {recursive: true, force: true});
  }

  private keep(record: BoxRecord): Kept {
    this.tokens.set(record.token, record.id);
    const managed = new ManagedBox({
      id: record.id,
      driver: this.deps.driver,
      platform: this.deps.platform,
      contents: () => this.contentsOf(kept.record),
      installed: () => kept.record.tree,
      keepInstalled: async tree => {
        const next: BoxRecord = {...kept.record};
        if (tree === undefined) {
          delete next.tree;
        } else {
          next.tree = tree;
        }
        await this.registry.put(next);
        kept.record = next;
      },
      onState: state => {
        for (const listener of this.listeners.get(record.id) ?? []) {
          listener(state);
        }
      },
    });
    const kept: Kept = {managed, record};
    this.boxes.set(record.id, kept);
    return kept;
  }

  /**
   * A box's tree, as it starts: the clients of the services whose `call` it
   * holds, each as registered now, or last.
   */
  private async contentsOf(record: BoxRecord): Promise<Contents> {
    const specs = await this.heldSpecs({id: record.owner, box: record.id});
    const image = {
      name: record.image,
      ref: record.imageRef,
      description: record.imageDescription,
      node: record.node,
      nodeVersion: record.nodeVersion,
    };
    return await contentsOf(specs, image, {
      store: this.store,
      specs: this.specs,
      runtime: this.runtime,
    });
  }

  private find(id: string): Kept {
    const kept = this.boxes.get(id);
    if (kept === undefined) throw noBox(id);
    return kept;
  }

  /**
   * Box `id`, which `by` must manage, holding its `fleet:box/<id>`; one it
   * does not refused as a box not known.
   */
  private reached(id: string, by: Principal): Kept {
    const kept = this.find(id);
    if (!this.caps.holds(by, boxCap(id))) throw noBox(id);
    return kept;
  }

  private infoOf({managed, record}: Kept): Box {
    return create(BoxSchema, {
      id: record.id,
      image: record.image,
      labels: record.labels,
      env: record.env,
      services: this.heldOf({id: record.owner, box: record.id}).sort(),
      createdAt: timestampFromDate(new Date(record.createdAt)),
      state: managed.state,
      owner: record.owner,
      parent: record.parents?.[0] ?? '',
    });
  }
}

/** A refusal: `name` is the gateway's own service, which no server serves. */
function ownService(name: string): ConnectError {
  return new ConnectError(
    `fleet: ${name} is the gateway's own service, which no server serves`,
    Code.InvalidArgument,
  );
}
