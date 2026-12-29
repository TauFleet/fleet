/**
 * The services plugged into the gateway (docs/fleet-gateway/services/index.md).
 * A server stages a spec (./specs.ts), uploads its package, and opens a tunnel,
 * which registers the service (./registrations.ts).
 *
 * This also says where a call of a service goes, and what its server is told of
 * who calls. So it does for the gateway's own `tau` (../own/tau.ts), which
 * calls the agents of tau backends.
 * @module @sleepymug/fleet-gateway/services/services
 */

import {create} from '@bufbuild/protobuf';
import {Code, ConnectError} from '@connectrpc/connect';
import {
  type Service,
  ServiceSchema,
  type StageServiceRequest,
} from '@sleepymug/fleet-protocol/gateway';
import type {AcceptedTunnel, Upstream} from '@sleepymug/fleet-protocol/net';
import {
  CALL_CAP,
  capName,
  encodeCaller,
  SERVICE_ID,
} from '@sleepymug/fleet-protocol/wire';
import {FLEET_TAU_SERVICE as TAU_SERVICE} from '@sleepymug/tau/fleet';
import {type Backend, isTauBackend} from '@sleepymug/tau/rpc';
import type {Boxes} from '../boxes/boxes.ts';
import {type Caps, heldOfSpace} from '../caps/caps.ts';
import {declare} from '../caps/granting.ts';
import {callOf} from '../caps/names.ts';
import type {Space, SpaceName} from '../caps/spaces.ts';
import type {Database} from '../db/database.ts';
import {
  noCap,
  noPackage,
  noService,
  tokenRemoved,
  unknownSpec,
} from '../failure.ts';
import {OWN_CAPS} from '../own/fleet.ts';
import {isOwn, type OwnServices} from '../own/index.ts';
import {tauFor, type TauUpstream} from '../own/tau.ts';
import type {Platform} from '../platform.ts';
import type {Store} from '../store/store.ts';
import type {Principal} from '../users/principal.ts';
import {compareText} from '../util/order.ts';
import {capClassesOf} from './cap-classes.ts';
import {spaceOf} from './live.ts';
import type {Offered, Opener, Registrations} from './registrations.ts';
import type {Spec} from './records.ts';
import type {Specs} from './specs.ts';

/** What the services are built on. */
export interface ServicesDeps {
  db: Database;
  store: Store;
  specs: Specs;
  registrations: Registrations;
  /** The gateway's own services' specs. */
  own: OwnServices;
  caps: Caps;
  /** Its boxes, whose programs call its services. */
  boxes: Boxes;
  platform: Pick<Platform, 'log'>;
}

/** A service, as its server's tunnel names it. */
export interface NamedService {
  readonly name: string;
  /** Its spec, staged, by its digest. */
  readonly spec: string;
  /** The id its server gives it; none for one that gives none. */
  readonly id?: string;
}

/** Where a call of a service goes, and who it is told calls. */
export interface CallTo {
  readonly upstream: Upstream;
  /** The caller, as `fleet-caller-bin` says it. */
  readonly caller: string;
}

/** A service there now, as a caller reaches it. */
interface Reached {
  readonly upstream: Upstream;
  /** The caps the caller holds of it, each without its name. */
  readonly caps: readonly string[];
}

/** The services, as the gateway's surface asks of them. */
export class Services {
  constructor(private readonly deps: ServicesDeps) {}

  // Plugging in.

  /**
   * Stage a server's spec; `tau` and `fleet` are the gateway's own, which none
   * serves.
   */
  async stage(request: StageServiceRequest): Promise<Spec> {
    if (isOwn(request.name)) throw ownService(request.name);
    return await this.deps.specs.stage(request);
  }

  /** Take in a package, which must have `digest`. */
  async upload(
    digest: string,
    archive: AsyncIterable<Uint8Array>,
  ): Promise<void> {
    const {store} = this.deps;
    if (await store.has(digest)) {
      // Read, so the uploader is not left waiting, and pass over.
      for await (const _ of archive) {
        /* the store has it */
      }
      return;
    }
    await store.receive(digest, archive);
  }

  /**
   * Register the service `named`, as `opener`'s, for as long as the tunnel that
   * `accept` takes lasts. Its caps are declared first, so that they are held
   * once it is there. A public service needs `fleet:services.public`. A name
   * that another server has is refused.
   */
  async register(
    named: NamedService,
    opener: Opener,
    accept: () => AcceptedTunnel,
  ): Promise<void> {
    const {id} = named;
    if (id !== undefined && !SERVICE_ID.test(id)) {
      throw new ConnectError(
        `fleet: ${JSON.stringify(id)} is no service's id: letters, digits, ., _ and -`,
        Code.InvalidArgument,
      );
    }
    const spec = await this.specOf(named);
    if (spec.public) {
      await this.deps.caps.need(
        {user: opener.user},
        OWN_CAPS.publicServices,
        'serving a public service',
      );
    }
    const offered: Offered = {spec, id, opener};
    await this.deps.registrations.register(
      offered,
      () => this.declare(offered),
      accept,
    );
  }

  /** The spec a tunnel names, checked as one a server may serve now. */
  private async specOf({name, spec: digest}: NamedService): Promise<Spec> {
    if (isOwn(name)) throw ownService(name);
    const spec = await this.deps.specs.get(digest);
    if (spec === undefined || spec.name !== name) throw unknownSpec(digest);
    if (spec.package !== '' && !(await this.deps.store.has(spec.package))) {
      throw noPackage(spec.package);
    }
    return spec;
  }

  /**
   * Declare the caps of a service that registers; refused if the token its
   * tunnel said was removed since.
   */
  private async declare(offered: Offered): Promise<void> {
    const {spec, opener} = offered;
    await this.deps.db.transaction(async records => {
      const token = await records.tokens.withHash(opener.tokenHash);
      if (token === undefined) throw tokenRemoved();
      await declare(records, {
        ...spaceOf(offered),
        serverUser: opener.user,
        spec: spec.digest,
        classes: spec.caps,
      });
    });
  }

  /**
   * Forget the service `name`, with every cap of it, as `by` asks, a client:
   * its own private one, else the public one, which needs
   * `fleet:services.public`. One that is registered now is refused.
   */
  async forget(by: Principal, name: string): Promise<void> {
    if (by.box !== undefined) {
      throw new ConnectError(
        "fleet: a service is a client's to forget, as it is to serve, not a box's",
        Code.PermissionDenied,
      );
    }
    if (isOwn(name)) throw ownService(name);
    const {db, registrations, platform} = this.deps;
    const forgotten = await this.known(by, name);
    const isPublic = forgotten.user === undefined;
    await db.transaction(async records => {
      // Checked in the transaction: a server that registers after this waits
      // for the transaction to end before it declares its caps.
      if (registrations.isTaken({name, public: isPublic}, by.user)) {
        throw new ConnectError(
          `fleet: ${name} is registered now; stop its server first`,
          Code.FailedPrecondition,
        );
      }
      await records.spaces.deleteNamed(forgotten);
    });
    const whose = isPublic ? 'public' : `${by.user}'s own`;
    platform.log(`forgot ${name}, ${whose}`);
  }

  /** The service that `by` forgets by `name`, as {@link forget} says. */
  private async known(by: Principal, name: string): Promise<SpaceName> {
    const {spaces} = this.deps.db.records;
    const mine: SpaceName = {service: name, user: by.user};
    if (await spaces.isKnown(mine)) return mine;
    const shared: SpaceName = {service: name};
    if (!(await spaces.isKnown(shared))) {
      throw noService(`no service ${name} is known`);
    }
    await this.deps.caps.need(
      by,
      OWN_CAPS.publicServices,
      'forgetting a public service',
    );
    return shared;
  }

  // Calling.

  /**
   * The services `by` reaches now, by name, the gateway's own among them; and,
   * `withAway`, those away ({@link away}).
   */
  async list(by: Principal, withAway = false): Promise<Service[]> {
    const own = await this.deps.own.all();
    const registered = this.deps.registrations.resolved(by.user);
    const there = [...own, ...registered.map(({spec}) => spec)];
    const away = withAway ? await this.away(by) : [];
    const listed = await Promise.all([
      ...there.map(spec => this.describe(spec)),
      ...away.map(spec => this.describe(spec, true)),
    ]);
    return listed.sort((a, b) => compareText(a.name, b.name));
  }

  /**
   * The specs of the services that are away, as each was registered last: those
   * of `by`'s user's own, and the public ones, that no server serves now.
   */
  private async away(by: Principal): Promise<Spec[]> {
    const {db, registrations, specs} = this.deps;
    const known = await db.records.spaces.reachedBy(by.user);
    const away = known.filter(({service, user, isLast}) => {
      const named = {name: service, public: user === undefined};
      return isLast && !registrations.isTaken(named, by.user);
    });
    const digests = away
      .map(({spec}) => spec)
      // The gateway's own have none.
      .filter(digest => digest !== undefined);
    const kept = await Promise.all(digests.map(digest => specs.get(digest)));
    return kept.filter(spec => spec !== undefined);
  }

  /** A service, as the API says it. */
  private async describe(spec: Spec, away = false): Promise<Service> {
    const commands = Object.keys(await this.deps.specs.bin(spec)).sort();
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
      caps: capClassesOf(spec.caps),
      away,
    });
  }

  /**
   * Where a call of service `name` from `by` goes, and who the service is told
   * calls. Refused unless `by` holds the service's `call`.
   */
  async callTo(name: string, by: Principal): Promise<CallTo> {
    const reached = await this.reach(name, by);
    if (reached === undefined) {
      throw noService(`no service ${name} is registered now`);
    }
    if (!reached.caps.includes(CALL_CAP)) {
      throw noCap(by, capName(callOf(name)), `calling ${name}`);
    }
    return this.told(reached, by);
  }

  /** Service `name` as `by`'s calls reach it now; none if none is there. */
  private async reach(
    name: string,
    by: Principal,
  ): Promise<Reached | undefined> {
    const held = await this.deps.caps.heldOf(by, name);
    // Last, once nothing more is awaited, so that it is the one there now.
    const registration = this.deps.registrations.resolve(name, by.user);
    if (registration === undefined) return undefined;
    const {upstream} = registration;
    return {upstream, caps: heldOfSpace(held, spaceOf(registration))};
  }

  /** A call from `by` to a service it reaches, told who calls. */
  private told({upstream, caps}: Reached, by: Principal): CallTo {
    const from = this.deps.boxes.callerOf(by);
    return {upstream, caller: encodeCaller({from, caps: [...caps]})};
  }

  /**
   * The gateway's service `tau`, for a call from `by`. Its agents are those of
   * the tau backends whose `call` `by` holds. A backend is told `by` calls, as
   * any service is. One that is not registered now is listed as away.
   */
  async tauFor(by: Principal): Promise<Backend> {
    await this.deps.caps.need(by, callOf(TAU_SERVICE), 'calling tau');
    return tauFor(async () => {
      const held = await this.deps.caps.callsOf(by);
      const backends = await Promise.all(
        held.map(space => this.tauBackend(space, by)),
      );
      return backends.filter(backend => backend !== undefined);
    });
  }

  /** The tau backend that a service is for `by`; none if it is none. */
  private async tauBackend(
    {service: name, spec: digest}: Space,
    by: Principal,
  ): Promise<TauUpstream | undefined> {
    // The gateway's own services have none.
    if (digest === undefined) return undefined;
    const spec = await this.deps.specs.get(digest);
    if (spec === undefined || !isTauBackend(spec.services)) return undefined;
    const reached = await this.reach(name, by);
    if (reached === undefined) return {name};
    // Revoked since it was asked for.
    if (!reached.caps.includes(CALL_CAP)) return undefined;
    return {name, there: this.told(reached, by)};
  }
}

/** A refusal: `name` is the gateway's own service, which no server serves. */
function ownService(name: string): ConnectError {
  return new ConnectError(
    `fleet: ${name} is the gateway's own service, which no server serves`,
    Code.InvalidArgument,
  );
}
