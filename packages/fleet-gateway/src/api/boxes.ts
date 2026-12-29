/**
 * fleet.gateway.v1's `Boxes`, served from the gateway's boxes: each call as the
 * gateway does it (../boxes/boxes.ts), a watch as long as its call lasts; a box
 * made stamped with its caller's user, for its maker, and each other reached
 * by those that manage it, holding its `fleet:box/<id>` (../caps/caps.ts), but
 * that a holder of `fleet:boxes.admin` lists, stops and removes any.
 * @module @sleepymug/fleet-gateway/api/boxes
 */

import {create} from '@bufbuild/protobuf';
import type {ConnectRouter, HandlerContext} from '@connectrpc/connect';
import type {BoxState} from '@sleepymug/fleet-protocol/gateway';
import {
  Boxes,
  type WatchBoxResponse,
  WatchBoxResponseSchema,
} from '@sleepymug/fleet-protocol/gateway';
import {principalOf} from '../users/principal.ts';
import type {FleetGateway} from '../gateway.ts';

/** The routes of `Boxes`, each call as `gateway` does it. */
export function boxesRoutes(
  gateway: FleetGateway,
): (router: ConnectRouter) => void {
  return router =>
    router.service(Boxes, {
      create: (req, ctx) => gateway.boxes.create(req, principalOf(ctx)),
      list: async ({labels, all}, ctx) => {
        const {boxes} = gateway;
        const by = principalOf(ctx);
        const listed = all ? boxes.listAll(labels, by) : boxes.list(labels, by);
        return {boxes: await listed};
      },
      get: (req, ctx) => gateway.boxes.get(req.box, principalOf(ctx)),
      start: async (req, ctx) => {
        const box = await gateway.boxes.managed(req.box, principalOf(ctx));
        await box.start();
        return {};
      },
      stop: async (req, ctx) => {
        await gateway.boxes.stop(req.box, principalOf(ctx));
        return {};
      },
      remove: async (req, ctx) => {
        await gateway.boxes.remove(req.box, principalOf(ctx));
        return {};
      },
      watch: (req, ctx) => watch(gateway, req.box, ctx),
    });
}

/**
 * A box's state, now and at each change, until it is removed or the call ends.
 */
async function* watch(
  gateway: FleetGateway,
  box: string,
  ctx: HandlerContext,
): AsyncGenerator<WatchBoxResponse> {
  const states: Array<BoxState | 'removed'> = [];
  let wake: (() => void) | undefined;
  const stop = await gateway.boxes.watch(box, principalOf(ctx), state => {
    states.push(state);
    wake?.();
  });
  const onAbort = (): void => {
    wake?.();
  };
  ctx.signal.addEventListener('abort', onAbort);
  try {
    while (!ctx.signal.aborted) {
      const state = states.shift();
      if (state === 'removed') return;
      if (state !== undefined) {
        yield create(WatchBoxResponseSchema, {state});
        continue;
      }
      await new Promise<void>(resolve => {
        wake = resolve;
      });
      wake = undefined;
    }
  } finally {
    stop();
    ctx.signal.removeEventListener('abort', onAbort);
  }
}
