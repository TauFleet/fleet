/**
 * The names of caps (docs/fleet-gateway/caps.md): `<service>:<class>`, or
 * `<service>:<class>/<param>` for an instance. Here a name a caller says is
 * read, and the caps the gateway checks itself are named.
 * @module @sleepymug/fleet-gateway/caps/names
 */

import {Code, ConnectError} from '@connectrpc/connect';
import {
  CALL_CAP,
  type CapName,
  FLEET_SERVICE,
  parseCap,
} from '@sleepymug/fleet-protocol/wire';

/** The gateway's own class of the caps that each manage a box. */
export const BOX_CLASS = 'box';

/** The cap that manages box `id`, `fleet:box/<id>`. */
export function boxCap(id: string): CapName {
  return {service: FLEET_SERVICE, class: BOX_CLASS, param: id};
}

/** The gateway's own class of the caps that each hold a volume. */
export const VOLUME_CLASS = 'volume';

/** The cap that holds volume `id`, `fleet:volume/<id>`. */
export function volumeCap(id: string): CapName {
  return {service: FLEET_SERVICE, class: VOLUME_CLASS, param: id};
}

/** A service's `call`. */
export function callOf(service: string): CapName {
  return {service, class: CALL_CAP};
}

/** A cap's name without its service's, as the service is told it. */
export function nameInService(cap: Pick<CapName, 'class' | 'param'>): string {
  return cap.param === undefined ? cap.class : `${cap.class}/${cap.param}`;
}

/** The cap `name` names; refused if it is no cap's name. */
export function parseName(name: string): CapName {
  const cap = parseCap(name);
  if (cap === undefined) {
    throw new ConnectError(
      `fleet: ${JSON.stringify(name)} is no cap: <service>:<class>, or <service>:<class>/<param>`,
      Code.InvalidArgument,
    );
  }
  return cap;
}
