/**
 * Finds what a name is of (docs/fleet-gateway/caps.md): the service a
 * service's name is, and the cap a cap's name is, for the user who says it.
 *
 * A name is the service registered by it now. With none registered, it is the
 * one that was registered by it last, so that a cap can be granted while its
 * service is away. Either way, a user's own private service comes before the
 * public one.
 * @module @sleepymug/fleet-gateway/caps/naming
 */

import {Code, ConnectError} from '@connectrpc/connect';
import {capName, type CapName} from '@sleepymug/fleet-protocol/wire';
import type {Records} from '../db/records.ts';
import {nameOf, type Principal} from '../users/principal.ts';
import type {CapRecord} from './cap-records.ts';
import {type CapClassSpec, isSingular} from './classes.ts';
import {parseName} from './names.ts';
import {
  isReachedBy,
  isSameSpace,
  type LiveServices,
  type Space,
  type SpaceId,
} from './spaces.ts';

/** The cap a name is of. Its service declares its class. */
export interface NamedCap extends CapName {
  readonly space: Space;
  /** Its record; none for an instance never created. */
  readonly record?: CapRecord;
}

/** Finds the services and the caps that names are of, in `records`. */
export class Naming {
  constructor(
    private readonly records: Records,
    private readonly live: LiveServices,
  ) {}

  /** The services `user` reaches by name, one for each name. */
  async reached(user: string): Promise<Space[]> {
    const declared = await this.records.spaces.reachedBy(user);
    const byName = new Map<string, Space[]>();
    for (const space of declared) {
      const others = byName.get(space.service) ?? [];
      byName.set(space.service, [...others, space]);
    }
    const named = [...byName].map(([service, spaces]) =>
      pick(spaces, this.live.resolve(service, user)),
    );
    return named.filter(space => space !== undefined);
  }

  /**
   * The cap `name`, as `by` says it to grant or revoke one of `to`'s. If `by`'s
   * own server serves a service by the name that `to`'s user reaches, the cap
   * is of that one. Else it is of the one `to`'s user reaches by the name.
   */
  async capOf(by: Principal, to: Principal, name: string): Promise<NamedCap> {
    const cap = parseName(name);
    const served = await this.servedBy(by, cap.service);
    const space =
      served !== undefined && isReachedBy(served, to.user)
        ? served
        : await this.reachedAs(cap.service, to.user);
    return await this.capIn(space, cap);
  }

  /** The cap `name`, of a service that `by`'s own server serves now. */
  async servedCap(by: Principal, name: string): Promise<NamedCap> {
    const cap = parseName(name);
    const space = await this.servedBy(by, cap.service);
    if (space === undefined) {
      throw new ConnectError(
        `fleet: ${cap.service}'s instances are its server's to make, which ${nameOf(by)} is not`,
        Code.PermissionDenied,
      );
    }
    return await this.capIn(space, cap);
  }

  /** The service that `user` reaches by the name `service`. */
  private async reachedAs(
    service: string,
    user: string,
  ): Promise<Space | undefined> {
    const reached = await this.reached(user);
    return reached.find(space => space.service === service);
  }

  /** The service `service` that `by`'s server serves now; none for a box. */
  private async servedBy(
    by: Principal,
    service: string,
  ): Promise<Space | undefined> {
    if (by.box !== undefined) return undefined;
    const served = this.live.served(service, by.user);
    if (served === undefined) return undefined;
    return await this.records.spaces.get(served);
  }

  /** The cap `cap` of `space`, refused unless the service declares it. */
  private async capIn(
    space: Space | undefined,
    cap: CapName,
  ): Promise<NamedCap> {
    const classes =
      space === undefined ? [] : await this.records.spaces.classesOf(space.key);
    const capClass = classes.find(({name}) => name === cap.class);
    if (space === undefined || capClass === undefined) {
      throw new ConnectError(
        `fleet: no service known here declares ${capName({service: cap.service, class: cap.class})}`,
        Code.NotFound,
      );
    }
    checkKind(capClass, cap);
    const record = await this.records.caps.get(space.key, cap.class, cap.param);
    return {...cap, space, record};
  }
}

/** Which of `spaces`, all by one name, the name is: `live`, or the last. */
function pick(
  spaces: readonly Space[],
  live: SpaceId | undefined,
): Space | undefined {
  if (live !== undefined) return spaces.find(each => isSameSpace(each, live));
  const last = spaces.filter(({isLast}) => isLast);
  return last.find(({user}) => user !== undefined) ?? last[0];
}

/**
 * Refuse a cap whose name does not fit its class: an instance has a param, and
 * a singular cap none.
 */
function checkKind(capClass: CapClassSpec, cap: CapName): void {
  const isInstance = cap.param !== undefined;
  if (isInstance && isSingular(capClass)) {
    throw new ConnectError(
      `fleet: ${capName(cap)} is a singular cap, which names no param`,
      Code.InvalidArgument,
    );
  }
  if (!isInstance && !isSingular(capClass)) {
    throw new ConnectError(
      `fleet: ${capName(cap)} is a class of instances, each <service>:<class>/<param>`,
      Code.InvalidArgument,
    );
  }
}
