/**
 * fleet.gateway.v1's `Caps`, served from the gateway's caps
 * (../caps/caps.ts): the caps a holder holds, the caller's own or a box's it
 * manages; a cap granted and revoked, by a box's manager, or the cap's
 * service's server; and an instance created and destroyed, by its service's
 * server alone.
 * @module @sleepymug/fleet-gateway/api/caps
 */

import {create} from '@bufbuild/protobuf';
import {Code, ConnectError, type ConnectRouter} from '@connectrpc/connect';
import {
  Caps,
  type Holder as HolderMessage,
  HeldCapSchema,
} from '@sleepymug/fleet-protocol/gateway';
import {principalOf, type Principal} from '../auth/principal.ts';
import type {FleetGateway} from '../gateway.ts';

/** The routes of `Caps`, each call as `gateway` does it. */
export function capsRoutes(
  gateway: FleetGateway,
): (router: ConnectRouter) => void {
  /** The holder a request names; the caller, for none. */
  const holderOf = (
    holder: HolderMessage | undefined,
    by: Principal,
  ): Principal => gateway.holderOf(holder?.of ?? {case: undefined}, by);
  return router =>
    router.service(Caps, {
      list: (req, ctx) => {
        const by = principalOf(ctx);
        const holder = holderOf(req.holder, by);
        if (holder.box === undefined && holder.id !== by.id) {
          throw new ConnectError(
            "fleet: a user lists its own caps, and its boxes'",
            Code.PermissionDenied,
          );
        }
        if (holder.box !== undefined && holder.box !== by.box) {
          gateway.caps.needManages(by, holder);
        }
        return {
          caps: gateway.caps
            .list(holder)
            .map(held => create(HeldCapSchema, held)),
        };
      },
      grant: async (req, ctx) => {
        const by = principalOf(ctx);
        await gateway.caps.grant(by, holderOf(req.holder, by), req.cap);
        return {};
      },
      revoke: async (req, ctx) => {
        const by = principalOf(ctx);
        await gateway.caps.revoke(by, holderOf(req.holder, by), req.cap);
        return {};
      },
      create: async (req, ctx) => {
        const by = principalOf(ctx);
        await gateway.caps.create(by, req.cap, holderOf(req.holder, by));
        return {};
      },
      destroy: async (req, ctx) => {
        await gateway.caps.destroy(principalOf(ctx), req.cap);
        return {};
      },
    });
}
