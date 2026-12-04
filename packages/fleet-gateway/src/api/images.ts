/**
 * fleet.gateway.v1's `Images`, served from the gateway's images
 * (../images/images.ts).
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
import type {FleetGateway} from '../gateway.ts';
import type {ImageRecord} from '../images/registry.ts';

/** The routes of `Images`, each call as `gateway` does it. */
export function imagesRoutes(
  gateway: FleetGateway,
): (router: ConnectRouter) => void {
  return router =>
    router.service(Images, {
      check: async req => {
        const {id, compatible, requirements} = await gateway.images.check(
          req.image,
        );
        return {id, compatible, requirements};
      },
      admit: async req =>
        imageOf(
          await gateway.images.admit(req.name, req.image, req.description),
        ),
      list: async () => ({
        images: (await gateway.images.list()).map(imageOf),
      }),
      remove: async req => {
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
