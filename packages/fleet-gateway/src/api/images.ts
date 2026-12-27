/**
 * fleet.gateway.v1's `Images`, served from the gateway's images
 * (../images/images.ts): checking, admitting and forgetting one for a holder
 * of `fleet:images.admin` alone (../caps/caps.ts).
 * @module @sleepymug/fleet-gateway/api/images
 */

import {create} from '@bufbuild/protobuf';
import {timestampFromDate} from '@bufbuild/protobuf/wkt';
import type {ConnectRouter} from '@connectrpc/connect';
import {
  type Image,
  Images,
  ImageSchema,
} from '@sleepymug/fleet-protocol/gateway';
import {principalOf, type Principal} from '../users/principal.ts';
import type {FleetGateway} from '../gateway.ts';
import type {ImageRecord} from '../images/records.ts';
import {OWN_CAPS} from '../own/fleet.ts';

/** The routes of `Images`, each call as `gateway` does it. */
export function imagesRoutes(
  gateway: FleetGateway,
): (router: ConnectRouter) => void {
  const needImages = (by: Principal, what: string): Promise<void> =>
    gateway.caps.need(by, OWN_CAPS.images, what);
  return router =>
    router.service(Images, {
      check: async (req, ctx) => {
        // It runs the image's own programs, as admitting does.
        await needImages(principalOf(ctx), 'checking an image');
        const {id, compatible, requirements} = await gateway.images.check(
          req.image,
        );
        return {id, compatible, requirements};
      },
      admit: async (req, ctx) => {
        await needImages(principalOf(ctx), 'admitting an image');
        return imageOf(
          await gateway.images.admit(req.name, req.image, req.description),
        );
      },
      list: async () => {
        const images = await gateway.images.list();
        return {images: images.map(imageOf)};
      },
      remove: async (req, ctx) => {
        await needImages(principalOf(ctx), 'forgetting an image');
        await gateway.images.remove(req.name);
        return {};
      },
    });
}

function imageOf(record: ImageRecord): Image {
  return create(ImageSchema, {
    name: record.name,
    ref: record.ref,
    id: record.id,
    node: record.node,
    nodeVersion: record.nodeVersion,
    description: record.description,
    admittedAt: timestampFromDate(new Date(record.admittedAt)),
  });
}
