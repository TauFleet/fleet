/**
 * The gateway's own service, `fleet` (docs/fleet-gateway/fleet.md): the
 * gateway's API, `fleet.gateway.v1`, its models, and the box API of the boxes
 * a box made, for the programs of a box made with it, on the box's own
 * socket, as the box, each call as what the box holds allows. The gateway
 * serves it itself (../http/server.ts); no
 * server may serve `fleet`. Its spec is the gateway's own (./index.ts), its
 * package the fleet SDK's, its client, so a box made with it has the `fleet`
 * command and the SDK.
 * @module @sleepymug/fleet-gateway/own/fleet
 */

import {createRequire} from 'node:module';
import {dirname} from 'node:path';
import {create, type DescFile} from '@bufbuild/protobuf';
import {
  type FileDescriptorSet,
  FileDescriptorSetSchema,
} from '@bufbuild/protobuf/wkt';
import {BOX_CLIENT} from '@sleepymug/fleet';
import {
  Boxes,
  Images,
  Models,
  Services,
  type StageServiceRequest,
  StageServiceRequestSchema,
} from '@sleepymug/fleet-protocol/gateway';
import {FLEET_SERVICE} from '@sleepymug/fleet-protocol/wire';

/** What the service is, for whoever lists the services, and a box's README. */
const DESCRIPTION =
  "The gateway's API, for this box, as far as the capabilities it holds go: the boxes it makes, and theirs, as its owner's, " +
  "the images and services they can be made with, and the models it calls, with its owner's credentials.";

/**
 * What a box made with the service is granted by default: making boxes, of
 * every image, and calling models.
 */
export const FLEET_GRANTS: readonly string[] = [
  'boxes.create',
  'image:*',
  'models',
];

/** The fleet SDK, as installed beside the gateway: the service's client. */
export const FLEET_PACKAGE: string = dirname(
  createRequire(import.meta.url).resolve('@sleepymug/fleet/package.json'),
);

/** The protobuf services the gateway serves a box made with it. */
const SERVED = [Boxes, Images, Services, Models];

/** The service's spec, its package's digest `pkg`. */
export function fleetServiceRequest(pkg: string): StageServiceRequest {
  return create(StageServiceRequestSchema, {
    name: FLEET_SERVICE,
    description: DESCRIPTION,
    schema: descriptorSet(SERVED.map(service => service.file)),
    services: SERVED.map(service => service.typeName),
    package: pkg,
    commands: {...BOX_CLIENT.commands},
    client: BOX_CLIENT.client,
    public: true,
  });
}

/** `files`, with every file they import, each after what it imports. */
function descriptorSet(files: readonly DescFile[]): FileDescriptorSet {
  const ordered: DescFile[] = [];
  const seen = new Set<string>();
  const visit = (file: DescFile): void => {
    if (seen.has(file.name)) return;
    seen.add(file.name);
    for (const dependency of file.dependencies) {
      visit(dependency);
    }
    ordered.push(file);
  };
  for (const file of files) {
    visit(file);
  }
  return create(FileDescriptorSetSchema, {
    file: ordered.map(file => file.proto),
  });
}
