/**
 * The gateway's own service, `arun` (../arun/service.ts), at
 * `/services/arun/`: arun's `Agents` and `Runs`, served by arun's routes,
 * each call checked as from a client the gateway does not trust, then done for
 * who calls, a box made with the service or a client, as the surface found it.
 * @module @sleepymug/fleet-gateway/api/arun
 */

import {
  Code,
  ConnectError,
  createContextKey,
  type ConnectRouter,
} from '@connectrpc/connect';
import {routes} from '@sleepymug/arun/rpc';
import type {User} from '../auth/principal.ts';
import type {FleetGateway} from '../gateway.ts';

/** Who calls the service: a box, by its id, or a client, its user. */
export type ArunCaller = {readonly box: string} | {readonly by: User};

/** Who calls, which the surface sets on every call of the service. */
export const ARUN_CALLER: ReturnType<
  typeof createContextKey<ArunCaller | undefined>
> = createContextKey<ArunCaller | undefined>(undefined);

/** The routes of the service, each call done by `gateway`. */
export function arunRoutes(
  gateway: FleetGateway,
): (router: ConnectRouter) => void {
  return routes(ctx => {
    const caller = ctx.values.get(ARUN_CALLER);
    if (caller === undefined) {
      throw new ConnectError('fleet: the call has no caller', Code.Internal);
    }
    return gateway.arunFor(caller);
  });
}
