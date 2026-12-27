/**
 * The services registered now, as the caps know services (../caps/spaces.ts).
 * The gateway's own, `fleet` and `tau`, are there as long as it runs.
 * @module @sleepymug/fleet-gateway/services/live
 */

import type {LiveServices, SpaceId} from '../caps/spaces.ts';
import {isOwn} from '../own/index.ts';
import type {Offered, Registrations} from './registrations.ts';

/** Which service a server's is, registered or registering. */
export function spaceOf({spec, id, opener}: Offered): SpaceId {
  const user = spec.public ? undefined : opener.user;
  return {service: spec.name, user, id};
}

/** The gateway's own services, and those in `registrations`. */
export function liveServices(registrations: Registrations): LiveServices {
  const spaceIf = (registered: Offered | undefined): SpaceId | undefined =>
    registered === undefined ? undefined : spaceOf(registered);
  return {
    resolve: (service, user) =>
      isOwn(service)
        ? {service}
        : spaceIf(registrations.resolve(service, user)),
    served: (service, user) => spaceIf(registrations.servedBy(service, user)),
  };
}
