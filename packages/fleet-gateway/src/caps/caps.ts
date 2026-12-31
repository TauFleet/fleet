/**
 * The caps (docs/fleet-gateway/caps.md): what each holder may do. A holder is
 * a user, as its clients call, or a box, as its programs do. A cap is one of a
 * service's classes, or an instance of one.
 *
 * This is what a call may ask of them: whether its principal holds a cap, what
 * a holder holds, and that a cap be granted, revoked, created or destroyed.
 * What is granted unasked, as things are made, is in ./granting.ts.
 *
 * The database says what each holder was granted, whether the cap's service is
 * registered or not. A cap counts only while its service is.
 * @module @sleepymug/fleet-gateway/caps/caps
 */

import {Code, ConnectError} from '@connectrpc/connect';
import {
  capName,
  type CapName,
  FLEET_SERVICE,
} from '@sleepymug/fleet-protocol/wire';
import type {BoxRecord} from '../boxes/records.ts';
import type {Database} from '../db/database.ts';
import type {Records} from '../db/records.ts';
import {noBox, noCap} from '../failure.ts';
import {OWN_CAPS} from '../own/fleet.ts';
import type {Principal} from '../users/principal.ts';
import {needUser} from '../users/present.ts';
import {compareText} from '../util/order.ts';
import type {HeldOfName} from './cap-records.ts';
import {type AskedCaps, grantBox, grantLine, needGranted} from './granting.ts';
import {BOX_CLASS, boxCap, nameInService, VOLUME_CLASS} from './names.ts';
import {type NamedCap, Naming} from './naming.ts';
import {
  compareSpaces,
  isReachedBy,
  isSameSpace,
  type LiveServices,
  type Space,
  type SpaceId,
} from './spaces.ts';

/** A cap a holder holds, as it is listed. */
export interface HeldCap {
  /** Its name. */
  readonly cap: string;
  /** What its class lets its holder do. */
  readonly description: string;
  /** Whether its service is registered now, so that it counts. */
  readonly registered: boolean;
}

/** The caps, as a call asks of them. */
export class Caps {
  /** @param live - the services registered now. */
  constructor(
    private readonly db: Database,
    private readonly live: LiveServices,
  ) {}

  // What is held.

  /**
   * Whether `holder` holds `cap`, of a service registered now.
   * @param records - those of the transaction it is asked in, if in one.
   */
  async holds(
    holder: Principal,
    cap: CapName,
    records: Records = this.db.records,
  ): Promise<boolean> {
    const granting = await records.caps.spacesGranting(holder, cap);
    const live = this.live.resolve(cap.service, holder.user);
    return (
      live !== undefined && granting.some(space => isSameSpace(space, live))
    );
  }

  /** Refuse, unless `holder` holds `cap`; `what` says what needs it. */
  async need(holder: Principal, cap: CapName, what: string): Promise<void> {
    if (!(await this.holds(holder, cap))) {
      throw noCap(holder, capName(cap), what);
    }
  }

  /**
   * Refuse, unless `by` manages the box `to`, holding its `fleet:box/<id>`. The
   * refusal says that no such box is known, as for one that is not there.
   * @param records - those of the transaction it is asked in, if in one.
   */
  async needManages(
    by: Principal,
    to: BoxPrincipal,
    records: Records = this.db.records,
  ): Promise<void> {
    if (!(await this.holds(by, boxCap(to.box), records))) throw noBox(to.box);
  }

  /**
   * Refuse, unless `by` may change what `holder` holds: a box it manages, or,
   * holding `fleet:users.admin`, any user.
   * @param records - those of the transaction it is asked in.
   */
  private async needGoverns(
    by: Principal,
    holder: Principal,
    records: Records,
  ): Promise<void> {
    if (isBox(holder)) {
      await this.needManages(by, holder, records);
    } else if (!(await this.holds(by, OWN_CAPS.users, records))) {
      const what = `changing the caps of ${holder.user}`;
      throw noCap(by, capName(OWN_CAPS.users), what);
    }
  }

  /** The boxes `holder` manages, by their ids. */
  async managedBy(holder: Principal): Promise<ReadonlySet<string>> {
    return await this.ownInstances(holder, BOX_CLASS);
  }

  /** The volumes `holder` holds, by their ids. */
  async volumesHeldBy(holder: Principal): Promise<ReadonlySet<string>> {
    return await this.ownInstances(holder, VOLUME_CLASS);
  }

  /** The instances of a class of the gateway's own that `holder` holds. */
  private async ownInstances(
    holder: Principal,
    className: string,
  ): Promise<ReadonlySet<string>> {
    const held = await this.db.records.caps.heldOf(holder, FLEET_SERVICE);
    const ids = held
      .filter(cap => cap.class === className)
      .map(({param}) => param);
    return new Set(ids.filter(id => id !== undefined));
  }

  /**
   * What `holder` holds of every service by the name `service`.
   * {@link heldOfSpace} picks what is of one of them.
   */
  async heldOf(
    holder: Principal,
    service: string,
  ): Promise<readonly HeldOfName[]> {
    return await this.db.records.caps.heldOf(holder, service);
  }

  /**
   * The caps `holder` holds of the services it reaches by name, as `by` asks:
   * its own, those of a box it manages, or, holding `fleet:users.admin`, any
   * user's.
   */
  async list(by: Principal, holder: Principal): Promise<HeldCap[]> {
    await this.needSees(by, holder);
    const {records} = this.db;
    const reached = await this.naming(records).reached(holder.user);
    const services = new Map(reached.map(({key, service}) => [key, service]));
    const listed: HeldCap[] = [];
    for (const held of await records.caps.heldBy(holder)) {
      const service = services.get(held.space);
      if (service === undefined) continue;
      listed.push({
        cap: `${service}:${nameInService(held)}`,
        description: held.description,
        registered: this.live.resolve(service, holder.user) !== undefined,
      });
    }
    return listed.sort((a, b) => compareText(a.cap, b.cap));
  }

  /** Refuse, unless `by` may see what `holder` holds, as {@link list} says. */
  private async needSees(by: Principal, holder: Principal): Promise<void> {
    if (isBox(holder)) {
      if (holder.box !== by.box) await this.needManages(by, holder);
    } else if (holder.user !== by.user) {
      const what = `listing the caps of ${holder.user}`;
      await this.need(by, OWN_CAPS.users, what);
      await needUser(this.db.records, holder.user);
    }
  }

  /**
   * The services whose `call` `holder` holds, of those it reaches by name, in
   * the order of {@link compareSpaces}. They need not be registered now.
   * @param records - those of the transaction it is asked in, if in one.
   */
  async callsOf(
    holder: Principal,
    records: Records = this.db.records,
  ): Promise<Space[]> {
    const reached = await this.naming(records).reached(holder.user);
    const held = new Set(await records.caps.callsHeldBy(holder));
    return reached.filter(({key}) => held.has(key)).sort(compareSpaces);
  }

  /** The services whose `call` each box of `user`'s holds, by the box's id. */
  async callsOfBoxes(user: string): Promise<ReadonlyMap<string, Space[]>> {
    const {records} = this.db;
    const reached = await this.naming(records).reached(user);
    const byKey = new Map(reached.map(space => [space.key, space]));
    const calls = new Map<string, Space[]>();
    for (const {box, space: key} of await records.caps.callsOfBoxes(user)) {
      const space = byKey.get(key);
      if (space === undefined) continue;
      calls.set(box, [...(calls.get(box) ?? []), space]);
    }
    return calls;
  }

  // Granting and revoking, as asked.

  /**
   * Grant the cap `name` to `to`, as `by` asks. A box's manager may grant it
   * what the manager holds, and so may a holder of `fleet:users.admin` a user.
   * The server of the cap's service may grant it to any
   * holder of the users it serves. An instance goes only to holders of its own
   * user's. The cap's service need not be registered.
   */
  async grant(by: Principal, to: Principal, name: string): Promise<void> {
    await this.db.transaction(async records => {
      const cap = await this.naming(records).capOf(by, to, name);
      const {space, param, record} = cap;
      const isAnothers = param !== undefined && record?.user !== to.user;
      if (record === undefined || isAnothers) {
        throw new ConnectError(`fleet: no cap ${name} is there`, Code.NotFound);
      }
      if (!serves(by, space, to)) {
        await this.needGoverns(by, to, records);
        await needGranted(records, by, cap, `granting ${name}`);
      }
      await needHolder(records, to);
      await records.caps.grant(to, [record.key]);
    });
  }

  /**
   * Revoke the cap `name` of `to`'s, as `by` asks: a box's manager; a holder of
   * `fleet:users.admin`, for any user but the admin; or the server of the cap's
   * service, for any holder of the users it serves.
   */
  async revoke(by: Principal, to: Principal, name: string): Promise<void> {
    await this.db.transaction(async records => {
      const {space, record} = await this.naming(records).capOf(by, to, name);
      if (!serves(by, space, to)) {
        await this.needGoverns(by, to, records);
        await needNotAdmin(records, to);
      }
      if (record !== undefined) await records.caps.revoke(to, record.key);
    });
  }

  /**
   * Create the instance `name`, as its service's server `by` asks, and grant it
   * to `to`'s line. It is then `to`'s user's. One that is there already is
   * granted to this line too, unless it is another user's, which is refused.
   */
  async create(by: Principal, name: string, to: Principal): Promise<void> {
    await this.db.transaction(async records => {
      const cap = await this.naming(records).servedCap(by, name);
      const {space, record} = cap;
      if (!serves(by, space, to)) {
        // Another user's box is one not known.
        if (to.box !== undefined) throw noBox(to.box);
        throw new ConnectError(
          `fleet: ${space.service}'s server makes its instances for its user's holders`,
          Code.PermissionDenied,
        );
      }
      const instance = {param: needInstance(cap), user: to.user};
      if (record !== undefined && record.user !== to.user) {
        throw new ConnectError(
          `fleet: the cap ${name} is another user's`,
          Code.AlreadyExists,
        );
      }
      await needHolder(records, to);
      const key =
        record?.key ??
        (await records.caps.addInstance(space.key, cap.class, instance));
      await grantLine(records, to, key);
    });
  }

  /** Destroy the instance `name`, as its service's server `by` asks. */
  async destroy(by: Principal, name: string): Promise<void> {
    await this.db.transaction(async records => {
      const cap = await this.naming(records).servedCap(by, name);
      needInstance(cap);
      if (cap.record !== undefined) await records.caps.delete(cap.record.key);
    });
  }

  /**
   * Grant a box that was just recorded its caps, as {@link grantBox} says, in
   * the transaction that records it, whose records are `records`.
   */
  async grantBox(
    records: Records,
    box: Pick<BoxRecord, 'id' | 'owner' | 'parents'>,
    by: Principal,
    asked: AskedCaps,
  ): Promise<void> {
    await grantBox(records, this.naming(records), box, by, asked);
  }

  private naming(records: Records): Naming {
    return new Naming(records, this.live);
  }
}

/**
 * The caps of `held` that are of `space`, each without its service's name, as
 * the service is told them.
 */
export function heldOfSpace(
  held: readonly HeldOfName[],
  space: SpaceId,
): string[] {
  return held
    .filter(cap => isSameSpace(cap.space, space))
    .map(nameInService)
    .sort();
}

/**
 * Whether `by` is the user whose server serves `space`, now or last, and `to`
 * is of a user it serves.
 */
function serves(by: Principal, space: Space, to: Principal): boolean {
  return (
    by.box === undefined &&
    space.serverUser === by.user &&
    isReachedBy(space, to.user)
  );
}

/** A box, as a holder of caps. */
type BoxPrincipal = Principal & {readonly box: string};

function isBox(holder: Principal): holder is BoxPrincipal {
  return holder.box !== undefined;
}

/**
 * Refuse the admin, whose caps go with being it: without them, no one could
 * manage the users.
 */
async function needNotAdmin(
  records: Records,
  {user, box}: Principal,
): Promise<void> {
  if (box !== undefined) return;
  const {admin} = await needUser(records, user);
  if (!admin) return;
  throw new ConnectError(
    `fleet: ${user} is the gateway's admin, whose caps go with being it`,
    Code.FailedPrecondition,
  );
}

/** Refuse a holder that is not there: a box or a user that is gone, or none. */
async function needHolder(
  records: Records,
  {user, box}: Principal,
): Promise<void> {
  if (box === undefined) {
    await needUser(records, user);
  } else if ((await records.boxes.get(box)) === undefined) {
    throw noBox(box);
  }
}

/** The param of `cap`, refused if it is no instance. */
function needInstance(cap: NamedCap): string {
  if (cap.param === undefined) {
    throw new ConnectError(
      `fleet: ${capName(cap)} names no instance: <service>:<class>/<param>`,
      Code.InvalidArgument,
    );
  }
  return cap.param;
}
