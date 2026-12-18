/**
 * What a call's principal holds, and the one check of every call against it
 * (docs/fleet-gateway/caps.md): a user holds what every user does, what it
 * is granted, in the users' file, the boxes it owns, and the services its
 * names resolve to; a box, what its maker granted it as it made it, and the
 * boxes it made, on down. A box is held by holding it, or a box it was made
 * under; one not held is not known, `NO_BOX`, so that none learns what it
 * does not hold is there. Anything else not held is refused,
 * `permission_denied`, saying what to hold.
 * @module @sleepymug/fleet-gateway/caps/access
 */

import {Code, ConnectError} from '@connectrpc/connect';
import type {Principal} from '../auth/principal.ts';
import type {BoxRecord} from '../boxes/registry.ts';
import {noBox} from '../failure.ts';
import type {Registration, Registrations} from '../services/registrations.ts';
import {covers} from './caps.ts';

/** What a check looks at beside the principal. */
export interface AccessWorld {
  /** Box `id`'s record, if it is there. */
  record(id: string): BoxRecord | undefined;
  registrations: Registrations;
  /** What every user holds, beside what it is granted and owns. */
  everyUser: readonly string[];
}

/** What principal `by` holds, and the checks of its calls against it. */
export class Access {
  /** What it holds by being granted it, and, a user, by being one. */
  readonly held: readonly string[];

  constructor(
    readonly by: Principal,
    private readonly world: AccessWorld,
  ) {
    this.held =
      by.box === undefined ? [...world.everyUser, ...by.grants] : by.grants;
  }

  /** Whether it holds `cap`. */
  holds(cap: string): boolean {
    if (cap.startsWith('box:') && cap !== 'box:*') {
      const record = this.world.record(cap.slice('box:'.length));
      return record !== undefined && this.holdsBox(record);
    }
    if (cap.startsWith('service:') && this.by.box === undefined) return true;
    return this.held.some(held => covers(held, cap));
  }

  /**
   * Refuse, `permission_denied`, unless it holds `cap`; `what` says what
   * needs it.
   */
  need(cap: string, what: string): void {
    if (!this.holds(cap)) {
      throw new ConnectError(
        `fleet: ${what} needs the capability ${cap}, which ${this.who()} does not hold`,
        Code.PermissionDenied,
      );
    }
  }

  /**
   * Whether it holds box `record`: a user, one it owns; a box, one it made,
   * on down; either, one under a box it holds `box:` of.
   */
  holdsBox(record: BoxRecord): boolean {
    const {by} = this;
    if (
      by.box === undefined
        ? record.owner === by.id
        : record.parents?.includes(by.box) === true
    ) {
      return true;
    }
    const line = [record.id, ...(record.parents ?? [])];
    return this.held.some(held => line.some(id => covers(held, `box:${id}`)));
  }

  /** Box `id`'s record, which it must hold, else a box not known. */
  needBox(id: string): BoxRecord {
    const record = this.world.record(id);
    if (record === undefined || !this.holdsBox(record)) throw noBox(id);
    return record;
  }

  /**
   * Where its calls of service `name` go, registered now, if it holds it: a
   * user's, its own by the name, else the public one; a box's, the one it
   * was granted, its owner's own or the public one, as it resolved when the
   * box was made, that one alone, or, granted `service:*`, as its owner's
   * names resolve now.
   */
  service(name: string): Registration | undefined {
    const {registrations} = this.world;
    const {by} = this;
    if (by.box === undefined) return registrations.resolve(name, by.id);
    const pinned = this.world
      .record(by.box)
      ?.grants.find(grant => grant.cap === `service:${name}`);
    if (pinned !== undefined) {
      return pinned.public === true
        ? registrations.findPublic(name)
        : registrations.findPrivate(name, by.id);
    }
    return this.holds(`service:${name}`)
      ? registrations.resolve(name, by.id)
      : undefined;
  }

  /** Every service it holds that is registered now, one a name, by name. */
  services(): Registration[] {
    const names = this.holds('service:*')
      ? this.world.registrations.resolved(this.by.id).map(({spec}) => spec.name)
      : this.held
          .filter(held => held.startsWith('service:'))
          .map(held => held.slice('service:'.length));
    return [...new Set(names)]
      .sort()
      .map(name => this.service(name))
      .filter(registration => registration !== undefined);
  }

  /**
   * The services it is shown, registered now: a user's, every one it serves
   * and every public one, a public one its own shadows too; a box's, those
   * it holds.
   */
  listed(): Registration[] {
    return this.by.box === undefined
      ? this.world.registrations.list(this.by.id)
      : this.services();
  }

  /** Who it is, as a refusal says it. */
  private who(): string {
    return this.by.box ?? this.by.id;
  }
}
