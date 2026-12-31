/**
 * fleet.gateway.v1's `Volumes`, served from the gateway's volumes
 * (../volumes/volumes.ts), each reached by those that hold its
 * `fleet:volume/<id>` (../caps/caps.ts), but that a holder of
 * `fleet:volumes.admin` lists and removes any.
 * @module @sleepymug/fleet-gateway/api/volumes
 */

import type {ConnectRouter} from '@connectrpc/connect';
import {Volumes} from '@sleepymug/fleet-protocol/gateway';
import type {FleetGateway} from '../gateway.ts';
import {principalOf} from '../users/principal.ts';

/** The routes of `Volumes`, each call as `gateway` does it. */
export function volumesRoutes(
  gateway: FleetGateway,
): (router: ConnectRouter) => void {
  const {volumes} = gateway;
  return router =>
    router.service(Volumes, {
      create: (req, ctx) => volumes.create(req.labels, principalOf(ctx)),
      list: async ({labels, all}, ctx) => {
        const by = principalOf(ctx);
        const listed = all
          ? volumes.listAll(labels, by)
          : volumes.list(labels, by);
        return {volumes: await listed};
      },
      get: (req, ctx) => volumes.get(req.volume, principalOf(ctx)),
      remove: async (req, ctx) => {
        await volumes.remove(req.volume, principalOf(ctx));
        return {};
      },
    });
}
