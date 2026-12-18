/**
 * The gateway (docs/fleet-gateway/index.md), put together from what it is
 * given: the boxes it made (./boxes/), each a container through its driver with
 * fleet's helper in it while it runs, kept until they are removed, and
 * running from their start until they are stopped, as their creators ask;
 * the images they run (./images/), each admitted by a name once it passes
 * the compatibility check, the helper, staged here, copied into each box;
 * the services (./services/), each a
 * spec staged and a server's tunnel naming it, whose clients and packages
 * it puts in the boxes made with them; its own services (./own/), `tau`,
 * which calls the agents of the services that are tau backends, with tau's
 * router, and `fleet`, its API, for a box's programs; and the models it
 * calls for its users, with pi-ai (./models/), and the credentials it calls
 * them with. Each box is its maker's, a user, and each call of a client's is
 * a user's, as the surface found it (./auth/principal.ts), who reaches the
 * boxes it may alone; a call of a box's program is the box's, which reaches
 * the boxes it made, and theirs, alone; a service is public, or a user's
 * private one. It knows nothing else of what
 * its services do: a box is its id, its labels, its owner and its services;
 * a service is its name, its schema and its server. Its HTTP/2
 * surface is ./http/; this is what that surface asks of it.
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
import {encodeCaller} from '@sleepymug/fleet-protocol/wire';
import {stageModules, stagePackage} from '@sleepymug/fleet-protocol/pack';
import type {AcceptedTunnel} from '@sleepymug/fleet-protocol/net';
import {FLEET_TAU_SERVICE as TAU_SERVICE} from '@sleepymug/tau/fleet';
import type {Backend} from '@sleepymug/tau/rpc';
import {isOwn, OwnServices} from './own/index.ts';
import {tauFor} from './own/tau.ts';
import {
  boxPrincipal,
  isAdmin,
  type Principal,
  type User,
} from './auth/principal.ts';
import {contentsOf, type Contents} from './boxes/contents.ts';
import type {BoxDriver, DriverTerminal, TerminalSpec} from './boxes/driver.ts';
import {helperLink} from './boxes/link.ts';
import {ManagedBox} from './boxes/managed.ts';
import {Registry, type BoxRecord} from './boxes/registry.ts';
import {noBox, noPackage, noService, unknownSpec} from './failure.ts';
import type {FleetPaths} from './home.ts';
import {Images} from './images/images.ts';
import {GatewayModels, type ModelsOptions} from './models/models.ts';
import type {Platform} from './platform.ts';
import {Registrations, type Registration} from './services/registrations.ts';
import {Specs, type Spec} from './services/specs.ts';
import {Store} from './store.ts';
import {messageOf} from './util/error.ts';
import {hashOf} from './util/hash.ts';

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

/** The gateway, as its HTTP/2 surface asks of it. */
export class FleetGateway {
  readonly store: Store;
  readonly specs: Specs;
  readonly registrations: Registrations;
  readonly images: Images;
  readonly models: GatewayModels;
  private readonly registry: Registry;
  /** The helper, staged in the store, by its digest. */
  private helper: Promise<string> | undefined;
  /** Its own services, `tau` and `fleet`. */
  private readonly own: OwnServices;
  /** What serves the boxes' own sockets, once the surface serves them. */
  private sockets: BoxSockets | undefined;
  private readonly boxes = new Map<
    string,
    {managed: ManagedBox; record: BoxRecord}
  >();
  /** Each box's id, by the hash of its token. */
  private readonly tokens = new Map<string, string>();
  private readonly listeners = new Map<string, Set<BoxListener>>();

  private constructor(
    private readonly deps: GatewayDeps,
    private readonly runtime: string,
  ) {
    this.store = new Store(deps.paths.store);
    this.specs = new Specs(deps.paths.specs, this.store);
    this.registry = new Registry(deps.paths.boxes);
    this.own = new OwnServices({
      specs: this.specs,
      store: this.store,
      arch: async () => (await deps.driver.platform()).arch,
    });
    this.images = new Images({
      dir: deps.paths.images,
      driver: deps.driver,
      platform: deps.platform,
      defaultRef: deps.image,
      helper: async () => this.store.path(await this.stagedHelper()),
    });
    this.registrations = new Registrations((name, owner, registration) => {
      deps.platform.log(
        registration === undefined
          ? `the service ${name} of ${owner} is gone`
          : `registered the ${registration.spec.public ? 'public' : 'private'} service ${name} of ${owner}, its spec ${registration.spec.digest.slice(0, 12)}`,
      );
    });
    this.models = new GatewayModels(
      deps.paths.models,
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
    await mkdir(deps.paths.home, {recursive: true, mode: 0o700});
    const store = new Store(deps.paths.store);
    const roots = await runtimeRoots();
    const runtime = await store.make(dir => stageModules(roots, dir));
    const gateway = new FleetGateway(deps, runtime);
    for (const record of await gateway.registry.list()) {
      gateway.keep(record);
    }
    // Admitted now, if it can be, so that a gateway whose own image is not
    // compatible says so as it starts; a box that needs it asks again.
    void gateway.images.defaultImage().catch((error: unknown) => {
      deps.platform.log(
        `the image ${deps.image} is not admitted: ${messageOf(error)}`,
      );
    });
    return gateway;
  }

  // The boxes.

  /**
   * Make a box, stopped, owned by `by`'s user, with the services it names,
   * each as registered now: the user's own by the name, else the public one,
   * which the box's calls go to from then on; `tau` and `fleet`, the
   * gateway's own. One a box's program makes is that box's child, its
   * lineage the box's and the box.
   */
  async createBox(request: CreateBoxRequest, by: Principal): Promise<Box> {
    const parents =
      by.box === undefined
        ? undefined
        : [by.box, ...(this.find(by.box).record.parents ?? [])];
    const image = await this.images.resolve(request.image);
    const specs = await Promise.all(
      request.services.map(async name => {
        if (isOwn(name)) return await this.own.spec(name);
        const registration = this.registrations.resolve(name, by.id);
        if (registration === undefined) {
          throw noService(`no service ${name} is registered`);
        }
        return registration.spec;
      }),
    );
    if (new Set(request.services).size !== request.services.length) {
      throw new ConnectError(
        'fleet: a box names each of its services once',
        Code.InvalidArgument,
      );
    }
    const commands = new Map<string, string>();
    const env: Record<string, string> = {};
    for (const spec of specs) {
      for (const command of Object.keys(await this.specs.bin(spec))) {
        const other = commands.get(command);
        if (other !== undefined) {
          throw new ConnectError(
            `fleet: ${other} and ${spec.name} both have the command ${command}`,
            Code.InvalidArgument,
          );
        }
        commands.set(command, spec.name);
      }
      Object.assign(env, spec.env);
    }
    Object.assign(env, request.env);
    const helper = await this.stagedHelper();
    const token = this.deps.platform.newToken();
    const record: BoxRecord = {
      id: `box-${this.deps.platform.newId()}`,
      image: image.name,
      imageId: image.id,
      imageRef: image.ref,
      imageDescription: image.description,
      node: image.node,
      nodeVersion: image.nodeVersion,
      helper,
      labels: {...request.labels},
      env,
      services: specs.map(spec => ({
        name: spec.name,
        spec: spec.digest,
        public: spec.public,
      })),
      token: hashOf(token),
      createdAt: this.deps.platform.now().toISOString(),
      owner: by.id,
      ...(parents === undefined ? {} : {parents}),
    };
    // The record first, so a gateway that dies before the container is made
    // leaves a box gone, never a container nothing knows.
    await this.registry.put(record);
    try {
      // Its socket served before its container is made, which mounts its
      // folder.
      await this.openSocket(record.id);
      await this.deps.driver.create({
        id: record.id,
        image: record.imageId,
        node: record.node,
        helper: this.store.path(record.helper),
        socketDir: this.socketDirOf(record.id),
        env: record.env,
        labels: record.labels,
        token,
      });
    } catch (error) {
      await this.deps.driver.remove(record.id).catch(() => {});
      await this.closeSocket(record.id).catch(() => {});
      await this.registry.delete(record.id);
      throw error;
    }
    this.deps.platform.log(
      `created ${record.id} for ${record.owner}${by.box === undefined ? '' : ` from ${by.box}`}${Object.entries(
        record.labels,
      )
        .map(([key, value]) => ` ${key}=${value}`)
        .join('')}`,
    );
    return this.infoOf(this.keep(record));
  }

  /**
   * Every box `by` reaches, oldest first, or those whose labels hold each of
   * `labels`.
   */
  listBoxes(labels: Readonly<Record<string, string>>, by: Principal): Box[] {
    return [...this.boxes.values()]
      .filter(
        ({record}) =>
          reaches(by, record) &&
          Object.entries(labels).every(
            ([key, value]) => record.labels[key] === value,
          ),
      )
      .sort((a, b) =>
        a.record.createdAt < b.record.createdAt
          ? -1
          : a.record.createdAt > b.record.createdAt
            ? 1
            : 0,
      )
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

  /**
   * Who calls on box `id`'s own socket: the box, acting for its owner, as a
   * user.
   */
  principalOfBox(id: string): Principal {
    return boxPrincipal(id, this.find(id).record.owner);
  }

  /** Refuse, unless box `id` was made with the service `name`. */
  needService(id: string, name: string): void {
    if (!this.find(id).record.services.some(service => service.name === name)) {
      throw noService(`${id} has no service ${name}`);
    }
  }

  /**
   * Who a service is told calls, as `fleet-caller-bin` says it: a box, its
   * id, labels and owner, or a client, its user.
   */
  callerFor(by: Principal): string {
    if (by.box === undefined) {
      return encodeCaller({from: {case: 'client', value: {user: by.id}}});
    }
    const {record} = this.find(by.box);
    return encodeCaller({
      from: {
        case: 'box',
        value: {id: record.id, labels: {...record.labels}, owner: record.owner},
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
      .sort((a, b) =>
        a.record.createdAt > b.record.createdAt
          ? -1
          : a.record.createdAt < b.record.createdAt
            ? 1
            : 0,
      );
    for (const child of made) {
      // One removed meanwhile is gone already.
      if (this.boxes.get(child.record.id) === child) await this.remove(child);
    }
    await this.remove(kept);
  }

  /** Remove a box, its container, its socket and its record. */
  private async remove(kept: {
    managed: ManagedBox;
    record: BoxRecord;
  }): Promise<void> {
    const id = kept.record.id;
    await kept.managed.remove(async () => {
      await this.registry.delete(id);
      this.boxes.delete(id);
      this.tokens.delete(kept.record.token);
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
  async services(by: User): Promise<Service[]> {
    const specs = [
      ...(await this.own.all()),
      ...this.registrations.list(by.id).map(({spec}) => spec),
    ].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    return await Promise.all(
      specs.map(async spec =>
        create(ServiceSchema, {
          name: spec.name,
          description: spec.description,
          services: [...spec.services],
          commands: Object.keys(await this.specs.bin(spec))
            .sort()
            .map(command => ({
              name: command,
              description: spec.commands[command] ?? '',
            })),
          env: {...spec.env},
          spec: spec.digest,
          public: spec.public,
        }),
      ),
    );
  }

  /**
   * The gateway's service `tau` for a call from `by`, a box, which must have
   * been made with it, or a client: its agents those of the tau backends of
   * the box's owner, or of the user, as its names resolve, each call carried
   * on as from the caller.
   */
  tauFor(by: Principal): Backend {
    if (by.box !== undefined) this.needService(by.box, TAU_SERVICE);
    return tauFor(() => this.registrations.resolved(by.id), this.callerFor(by));
  }

  /**
   * Where a call to service `name` goes, from `by`, a box, or a client: from a
   * box, the service of that name it was made with, the public one or its
   * owner's private one, that one alone, refused for a box made without it;
   * from a client, its user's own, else the public one.
   */
  serviceFor(name: string, by: Principal): Registration {
    let registration: Registration | undefined;
    if (by.box !== undefined) {
      const {record} = this.find(by.box);
      const service = record.services.find(service => service.name === name);
      if (service === undefined) {
        throw noService(`${by.box} has no service ${name}`);
      }
      registration = service.public
        ? this.registrations.findPublic(name)
        : this.registrations.findPrivate(name, record.owner);
    } else {
      registration = this.registrations.resolve(name, by.id);
    }
    if (registration === undefined) {
      throw noService(`no service ${name} is registered now`);
    }
    return registration;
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

  private keep(record: BoxRecord): {managed: ManagedBox; record: BoxRecord} {
    this.tokens.set(record.token, record.id);
    let contents: Promise<Contents> | undefined;
    const managed = new ManagedBox({
      id: record.id,
      driver: this.deps.driver,
      platform: this.deps.platform,
      contents: () => {
        contents ??= this.contentsOf(record).catch((error: unknown) => {
          contents = undefined;
          throw error;
        });
        return contents;
      },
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
    const kept: {managed: ManagedBox; record: BoxRecord} = {managed, record};
    this.boxes.set(record.id, kept);
    return kept;
  }

  private async contentsOf(record: BoxRecord): Promise<Contents> {
    const specs = await Promise.all(
      record.services.map(async ({name, spec: digest}) => {
        const spec = await this.specs.get(digest);
        if (spec === undefined) {
          throw new ConnectError(
            `fleet: the spec of ${record.id}'s service ${name} is gone from the gateway's home`,
            Code.DataLoss,
          );
        }
        return spec;
      }),
    );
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

  private find(id: string): {managed: ManagedBox; record: BoxRecord} {
    const kept = this.boxes.get(id);
    if (kept === undefined) throw noBox(id);
    return kept;
  }

  /**
   * Box `id`, which `by` must reach: one its user made, or any, for an admin;
   * for a box, one it made, or one of theirs; one it does not refused as a box
   * not known.
   */
  private reached(
    id: string,
    by: Principal,
  ): {managed: ManagedBox; record: BoxRecord} {
    const kept = this.find(id);
    if (!reaches(by, kept.record)) throw noBox(id);
    return kept;
  }

  private infoOf({
    managed,
    record,
  }: {
    managed: ManagedBox;
    record: BoxRecord;
  }): Box {
    return create(BoxSchema, {
      id: record.id,
      image: record.image,
      labels: record.labels,
      env: record.env,
      services: record.services.map(service => service.name),
      createdAt: timestampFromDate(new Date(record.createdAt)),
      state: managed.state,
      owner: record.owner,
      parent: record.parents?.[0] ?? '',
    });
  }
}

/**
 * Whether `by` reaches a box, `record`: an admin, every box; a user, those it
 * made; a box, those it made, and theirs, on down, alone, whatever its owner's
 * role.
 */
function reaches(by: Principal, record: BoxRecord): boolean {
  if (by.box !== undefined) return record.parents?.includes(by.box) === true;
  return isAdmin(by) || by.id === record.owner;
}

/** A refusal: `name` is the gateway's own service, which no server serves. */
function ownService(name: string): ConnectError {
  return new ConnectError(
    `fleet: ${name} is the gateway's own service, which no server serves`,
    Code.InvalidArgument,
  );
}
