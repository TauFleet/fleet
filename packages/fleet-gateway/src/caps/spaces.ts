/**
 * The services as the caps know them (docs/fleet-gateway/caps.md). Each is a
 * space of caps of its own, known by three things: its name, its user if it is
 * private, and the id its server gives it. Another service by the same name,
 * with another id, is another space.
 * @module @sleepymug/fleet-gateway/caps/spaces
 */

import {compareText} from '../util/order.ts';
import type {CapClassSpec} from './classes.ts';

/** A service's name: a private one's is its user's, a public one's all's. */
export interface SpaceName {
  readonly service: string;
  /** The user whose private service it is; none for a public one. */
  readonly user?: string;
}

/** Which service, of those by its name. */
export interface SpaceId extends SpaceName {
  /**
   * The id its server gives it; none for a server that gives none, and for the
   * gateway's own services.
   */
  readonly id?: string;
}

/** A service, as it declares its caps. */
export interface Declaration extends SpaceId {
  /**
   * The user whose server serves it, who manages its caps; none for the
   * gateway's own services, which no server serves.
   */
  readonly serverUser?: string;
  /** The digest of its spec; none for the gateway's own services. */
  readonly spec?: string;
  readonly classes: readonly CapClassSpec[];
}

/** A service that declared its caps, as it did last, without its classes. */
export interface Space extends Omit<Declaration, 'classes'> {
  /** The key of its record. */
  readonly key: number;
  /** Whether it declared its caps last of the services by its name. */
  readonly isLast: boolean;
}

/** The services registered now, as the caps ask of them. */
export interface LiveServices {
  /**
   * The service that `service` names for `user`: its own private one, else the
   * public one; or one of the gateway's own.
   */
  resolve(service: string, user: string): SpaceId | undefined;
  /** The service `service` that a server of `user`'s serves. */
  served(service: string, user: string): SpaceId | undefined;
}

/** Whether `a` and `b` are one service. */
export function isSameSpace(a: SpaceId, b: SpaceId): boolean {
  return a.service === b.service && a.user === b.user && a.id === b.id;
}

/** Whether `user` reaches `space`: a public service, or its own private one. */
export function isReachedBy(space: SpaceName, user: string): boolean {
  return space.user === undefined || space.user === user;
}

/**
 * Orders the services a box calls: the gateway's own, then its user's private
 * ones, then the public ones, each by name.
 */
export function compareSpaces(a: Space, b: Space): number {
  return placeOf(a) - placeOf(b) || compareText(a.service, b.service);
}

function placeOf(space: Space): number {
  if (space.serverUser === undefined) return 0;
  return space.user === undefined ? 2 : 1;
}
