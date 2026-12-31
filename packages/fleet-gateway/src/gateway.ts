/**
 * The gateway (docs/fleet-gateway/index.md), put together from its parts:
 * boxes, volumes, images, services, the gateway's own services, models, users,
 * their sessions and caps, each in its folder. It opens the database first and
 * closes it last.
 *
 * The HTTP surface (./http/) asks each part directly, and the gateway itself
 * only for what spans several, such as removing a user.
 * @module @sleepymug/fleet-gateway/gateway
 */

import {stageModules} from '@sleepymug/fleet-protocol/pack';
import {Boxes} from './boxes/boxes.ts';
import type {BoxDriver} from './boxes/driver.ts';
import {BoxFactory} from './boxes/factory.ts';
import {Helper} from './boxes/helper.ts';
import {BoxSockets} from './boxes/sockets.ts';
import {Caps} from './caps/caps.ts';
import {declare} from './caps/granting.ts';
import {runtimeRoots} from './codegen/index.ts';
import {Database} from './db/database.ts';
import type {FleetPaths} from './home.ts';
import {Images} from './images/images.ts';
import {installationOf} from './installation/installation.ts';
import {GatewayModels, type ModelsOptions} from './models/models.ts';
import {OWN_DECLARATIONS, OwnServices} from './own/index.ts';
import type {Platform} from './platform.ts';
import {cookieName} from './http/web-session.ts';
import {liveServices} from './services/live.ts';
import {type Registration, Registrations} from './services/registrations.ts';
import {Services} from './services/services.ts';
import {Specs} from './services/specs.ts';
import {Sessions} from './sessions/sessions.ts';
import {Store} from './store/store.ts';
import {deleteUnused} from './store/unused.ts';
import {Users} from './users/users.ts';
import {messageOf} from './util/error.ts';
import {hashOf} from './util/hash.ts';
import {Volumes} from './volumes/volumes.ts';

/** What the gateway is built on. */
export interface GatewayDeps {
  paths: FleetPaths;
  driver: BoxDriver;
  platform: Platform;
  /**
   * The gateway's own image, as the box backend names it. It is admitted as
   * `default`, which a box made without one runs.
   */
  image: string;
  /**
   * What its config says of its models, beyond pi-ai's own, and the environment
   * whose credentials are public.
   */
  models?: ModelsOptions;
}

/** The gateway's parts. */
interface Parts {
  readonly db: Database;
  readonly store: Store;
  readonly images: Images;
  readonly registrations: Registrations;
  readonly caps: Caps;
  readonly users: Users;
  readonly sessions: Sessions;
  readonly boxes: Boxes;
  readonly volumes: Volumes;
  readonly services: Services;
  readonly models: GatewayModels;
  readonly sessionCookie: string;
}

/** The gateway, as its HTTP surface asks of it. */
export class FleetGateway {
  readonly store: Store;
  readonly images: Images;
  readonly caps: Caps;
  readonly users: Users;
  readonly sessions: Sessions;
  readonly boxes: Boxes;
  readonly volumes: Volumes;
  readonly services: Services;
  readonly models: GatewayModels;
  /** The name of the cookie a browser says its session in. */
  readonly sessionCookie: string;
  private readonly db: Database;
  private readonly registrations: Registrations;
  /** Settles once its own image is admitted, or its log says why not. */
  private readonly admitted: Promise<void>;

  private constructor(
    private readonly deps: GatewayDeps,
    parts: Parts,
  ) {
    this.db = parts.db;
    this.store = parts.store;
    this.images = parts.images;
    this.registrations = parts.registrations;
    this.caps = parts.caps;
    this.users = parts.users;
    this.sessions = parts.sessions;
    this.boxes = parts.boxes;
    this.volumes = parts.volumes;
    this.services = parts.services;
    this.models = parts.models;
    this.sessionCookie = parts.sessionCookie;
    this.admitted = this.admitDefault();
  }

  /** Open the gateway in its home, which no other gateway may have open. */
  static async open(deps: GatewayDeps): Promise<FleetGateway> {
    const db = await Database.open(deps.paths.database);
    try {
      return new FleetGateway(deps, await partsOn(db, deps));
    } catch (error) {
      await db.close();
      throw error;
    }
  }

  /**
   * Admit its own image now, if it can be, so that a gateway whose image is not
   * compatible says so as it starts. A box that needs the image asks again.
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
   * Remove a user: its records, as {@link Users.removeRecords} says, then the
   * tunnels its servers opened, and its models' credentials.
   */
  async removeUser(id: string): Promise<void> {
    await this.users.removeRecords(id);
    this.registrations.closeOf(id);
    await this.models.forget(id).catch((error: unknown) => {
      // The user is gone all the same, and no other takes its id.
      this.deps.platform.log(
        `the credentials of ${id} are left: ${messageOf(error)}`,
      );
    });
  }

  /** Remove a token of a user's, and close the tunnels opened with it. */
  async removeToken(user: string, name: string): Promise<void> {
    const tokenHash = await this.users.removeTokenRecord(user, name);
    this.registrations.closeOf(user, tokenHash);
  }

  /**
   * Close the gateway. Its surface is closed first, so that nothing asks it
   * anything more. What still writes to the database is waited for, then the
   * database is closed, and another gateway may open in the home. The boxes run
   * on.
   */
  async close(): Promise<void> {
    await this.admitted;
    await this.boxes.settled();
    await this.volumes.settled();
    await this.models.usage.settled();
    await this.db.close();
  }
}

/** The gateway's parts, on its database, each given what it uses. */
async function partsOn(db: Database, deps: GatewayDeps): Promise<Parts> {
  const {paths, driver, platform} = deps;
  await declareOwn(db);
  const store = new Store(paths.store, db, platform);
  const specs = new Specs(db, store);
  const own = new OwnServices({specs, store, driver});
  const registrations = new Registrations((registration, isLive) => {
    const line = isLive ? registeredLine : goneLine;
    platform.log(line(registration));
  });
  const caps = new Caps(db, liveServices(registrations));
  const helper = new Helper(store, driver);
  const runtime = await stagedRuntime(store);
  await deleteUnused({db, store, helper, own, runtime, platform});
  const shared = {db, store, specs, own, caps, helper, runtime, platform};
  const {images, volumes, boxes} = await boxParts(shared, deps);
  const {deviceId} = await installationOf(db);
  return {
    db,
    store,
    images,
    registrations,
    caps,
    users: new Users(db, platform),
    sessions: new Sessions(db, platform),
    boxes,
    volumes,
    services: new Services({...shared, registrations, boxes}),
    sessionCookie: cookieName(hashOf(deviceId).slice(0, 8)),
    models: new GatewayModels({
      db,
      dir: paths.models,
      deviceId,
      platform,
      options: deps.models ?? {},
      serves: (service, user) =>
        registrations.servedBy(service, user) !== undefined,
    }),
  };
}

/** What the clients import, staged in the store, by its digest. */
async function stagedRuntime(store: Store): Promise<string> {
  const roots = await runtimeRoots();
  return await store.make(dir => stageModules(roots, dir));
}

/** Declare the caps of the gateway's own services, there as long as it runs. */
async function declareOwn(db: Database): Promise<void> {
  await db.transaction(async records => {
    for (const declaration of OWN_DECLARATIONS) {
      await declare(records, declaration);
    }
  });
}

/** What the boxes and the services are both built on. */
interface Shared {
  readonly db: Database;
  readonly store: Store;
  readonly specs: Specs;
  readonly own: OwnServices;
  readonly caps: Caps;
  readonly helper: Helper;
  /** The digest of what the clients import. */
  readonly runtime: string;
  readonly platform: Platform;
}

/** The boxes, the images they run, and the volumes they mount. */
async function boxParts(
  {db, store, specs, own, caps, helper, runtime, platform}: Shared,
  {paths, driver, image}: GatewayDeps,
): Promise<{images: Images; volumes: Volumes; boxes: Boxes}> {
  const images = new Images({
    db,
    driver,
    platform,
    defaultRef: image,
    helper: async () => store.path(await helper.digest()),
  });
  const volumes = new Volumes({db, driver: driver.volumes, platform, caps});
  const sockets = new BoxSockets(paths.boxSockets);
  const made = {db, driver, platform, caps, own, sockets};
  const boxes = await Boxes.open({
    ...made,
    factory: new BoxFactory({...made, store, images, volumes, helper}),
    contents: {store, specs, runtime},
  });
  return {images, volumes, boxes};
}

/** What the log says of a service registered. */
function registeredLine({spec, opener}: Registration): string {
  const kind = spec.public ? 'public' : 'private';
  return `registered the ${kind} service ${spec.name} of ${opener.user}, its spec ${spec.digest.slice(0, 12)}`;
}

/** What the log says of a service whose tunnel closed. */
function goneLine({spec, opener}: Registration): string {
  return `the service ${spec.name} of ${opener.user} is gone`;
}
