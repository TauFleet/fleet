/**
 * The gateway's own service, `tau` (../agents/service.ts), at
 * `/services/tau/`: arun's `Agents` and `Runs`, and tau's `Taus` and
 * `Registry`, served by tau's routes, each call checked as from a client the
 * gateway does not trust, then done for who calls, a box made with the
 * service or a client, as the surface found it (../agents/front.ts).
 * @module @sleepymug/fleet-gateway/api/agents
 */

import {
  Code,
  ConnectError,
  createContextKey,
  type ConnectRouter,
} from '@connectrpc/connect';
import {routes} from '@sleepymug/tau/rpc';
import type {User} from '../auth/principal.ts';
import type {FleetGateway} from '../gateway.ts';

/** Who calls the service: a box, by its id, or a client, its user. */
export type AgentCaller = {readonly box: string} | {readonly by: User};

/** Who calls, which the surface sets on every call of the service. */
export const AGENT_CALLER: ReturnType<
  typeof createContextKey<AgentCaller | undefined>
> = createContextKey<AgentCaller | undefined>(undefined);

/** The routes of the service, each call done by `gateway`. */
export function agentsRoutes(
  gateway: FleetGateway,
): (router: ConnectRouter) => void {
  return routes(ctx => {
    const caller = ctx.values.get(AGENT_CALLER);
    if (caller === undefined) {
      throw new ConnectError('fleet: the call has no caller', Code.Internal);
    }
    return gateway.agentsFor(caller);
  });
}
