/**
 * The gateway's own service, `tau` (../own/tau.ts), at `/services/tau/`:
 * tau's `Agents` and `Runs`, served by tau's routes, each call checked as from
 * a client the gateway does not trust, then done for who calls, a box or a
 * client holding `tau:call`, its principal, as the surface found it.
 * @module @sleepymug/fleet-gateway/api/tau
 */

import type {ConnectRouter} from '@connectrpc/connect';
import {routes} from '@sleepymug/tau/rpc';
import {principalOf} from '../users/principal.ts';
import type {FleetGateway} from '../gateway.ts';

/** The routes of the service, each call done by `gateway`. */
export function tauRoutes(
  gateway: FleetGateway,
): (router: ConnectRouter) => void {
  return routes(ctx => gateway.services.tauFor(principalOf(ctx)));
}
