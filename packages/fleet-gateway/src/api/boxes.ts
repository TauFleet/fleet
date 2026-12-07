/**
 * fleet.gateway.v1's `Boxes`, served from the gateway's boxes: each call as the
 * gateway does it (../gateway.ts), a watch as long as its call lasts; a box
 * made stamped with its caller, and each other reached by its caller alone,
 * if it made it, or an admin (../auth/principal.ts).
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
import {principalOf} from '../auth/principal.ts';
import type {FleetGateway} from '../gateway.ts';

/** The routes of `Boxes`, each call as `gateway` does it. */
export function boxesRoutes(
  gateway: FleetGateway,
): (router: ConnectRouter) => void {
  return router =>
    router.service(Boxes, {
      create: (req, ctx) => gateway.createBox(req, principalOf(ctx)),
      list: (req, ctx) => ({
        boxes: gateway.listBoxes(req.labels, principalOf(ctx)),
      }),
      get: (req, ctx) => {
        gateway.reach(req.box, principalOf(ctx));
        return gateway.getBox(req.box);
      },
      start: async (req, ctx) => {
        gateway.reach(req.box, principalOf(ctx));
        await gateway.box(req.box).start();
        return {};
      },
      stop: async (req, ctx) => {
        gateway.reach(req.box, principalOf(ctx));
        await gateway.box(req.box).stop();
        return {};
      },
      remove: async (req, ctx) => {
        gateway.reach(req.box, principalOf(ctx));
        await gateway.removeBox(req.box);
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
  gateway.reach(box, principalOf(ctx));
  const states: Array<BoxState | 'removed'> = [];
  let wake: (() => void) | undefined;
  const stop = gateway.watch(box, state => {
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
