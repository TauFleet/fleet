/**
 * fleet.gateway.v1's `Caps`, served from the gateway's caps
 * (../caps/caps.ts): the caps a holder holds, the caller's own or a box's it
 * manages; a cap granted and revoked, by a box's manager, or the cap's
 * service's server; and an instance created and destroyed, by its service's
 * server alone.
 * @module @sleepymug/fleet-gateway/api/caps
 */

import {create} from '@bufbuild/protobuf';
import type {ConnectRouter} from '@connectrpc/connect';
import {
  Caps,
  type Holder as HolderMessage,
  HeldCapSchema,
} from '@sleepymug/fleet-protocol/gateway';
import {principalOf, type Principal} from '../users/principal.ts';
import type {FleetGateway} from '../gateway.ts';

/** The routes of `Caps`, each call as `gateway` does it. */
export function capsRoutes(
  gateway: FleetGateway,
): (router: ConnectRouter) => void {
  /** The holder a request names, a box one there is; the caller, for none. */
  const holderOf = (
    holder: HolderMessage | undefined,
    by: Principal,
  ): Principal => {
    const of = holder?.of;
    switch (of?.case) {
      case 'user':
        return {user: of.value};
      case 'box':
        return gateway.boxes.principalOf(of.value);
      default:
        return by;
    }
  };
  return router =>
    router.service(Caps, {
      list: async (req, ctx) => {
        const by = principalOf(ctx);
        const held = await gateway.caps.list(by, holderOf(req.holder, by));
        return {caps: held.map(cap => create(HeldCapSchema, cap))};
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
