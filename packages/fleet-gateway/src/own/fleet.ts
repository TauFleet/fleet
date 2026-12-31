/**
 * The gateway's own service, `fleet` (docs/fleet-gateway/fleet.md): the
 * gateway's API, `fleet.gateway.v1`, its models, and the box API of the boxes
 * a box manages, for the programs of a box holding `fleet:call`, on the box's
 * own socket, as the box, of its owner's. The gateway serves it itself
 * (../http/server.ts); no server may serve `fleet`. Its spec is the gateway's
 * own (./index.ts), its package the fleet SDK's, its client, so a box holding
 * its `call` has the `fleet` command and the SDK; and its classes of caps are
 * the gateway's own (docs/fleet-gateway/caps.md).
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
  Caps,
  Images,
  Models,
  Services,
  type StageServiceRequest,
  StageServiceRequestSchema,
  Users,
  Volumes,
} from '@sleepymug/fleet-protocol/gateway';
import {
  CALL_CAP,
  type CapName,
  FLEET_SERVICE,
} from '@sleepymug/fleet-protocol/wire';
import type {CapClassSpec} from '../caps/classes.ts';
import {BOX_CLASS, VOLUME_CLASS} from '../caps/names.ts';
import {capClassesOf} from '../services/cap-classes.ts';

/** What the service is, for whoever lists the services, and a box's README. */
const DESCRIPTION =
  "The gateway's API, for this box, as its owner's: the boxes this box manages, those made for it among them, " +
  'the volumes it holds, which they can mount, ' +
  "the images and services they can be made with, the caps they hold, and the models it calls, with its owner's credentials.";

/**
 * Whom a cap of the admin's is granted: the admin alone. What it changes is
 * every user's, and a prompt may steer a box, so a box has it only as it is
 * granted it.
 */
const ADMINS = {admin: true, user: false, box: false};

/**
 * The service's classes of caps (docs/fleet-gateway/caps.md), the gateway's
 * own, declared as long as it runs.
 */
export const FLEET_CAPS: readonly CapClassSpec[] = [
  {
    name: CALL_CAP,
    description:
      "Calling the gateway's API, its models, and the box API and terminals of the boxes held; in a box, the fleet SDK and the command `fleet`.",
    defaults: {admin: true, user: true, box: false},
  },
  {
    name: BOX_CLASS,
    description:
      'A box, by its id: getting, watching, starting, stopping and removing it, its API and terminals, and granting it caps and revoking them.',
  },
  {
    name: VOLUME_CLASS,
    description:
      'A volume, by its id: getting and listing it, making boxes that mount it, and removing it, once no box does.',
  },
  {
    name: 'boxes.admin',
    description: "Listing, stopping and removing every user's boxes.",
    defaults: ADMINS,
  },
  {
    name: 'volumes.admin',
    description: "Listing and removing every user's volumes.",
    defaults: ADMINS,
  },
  {
    name: 'images.admin',
    description: 'Checking, admitting and forgetting the images boxes run.',
    defaults: ADMINS,
  },
  {
    name: 'services.public',
    description: 'Serving a public service, which every user reaches.',
    defaults: ADMINS,
  },
  {
    name: 'credentials.public',
    description:
      "Setting and dropping the public credentials, every user's that has none of its own.",
    defaults: ADMINS,
  },
  {
    name: 'users.admin',
    description:
      "Listing the users, adding and removing them, making one the admin, listing, making and removing any user's tokens, listing, granting and revoking any user's caps, and reading every user's usage of the models.",
    defaults: ADMINS,
  },
];

/** The gateway's own singular caps, by what each lets its holder do. */
export const OWN_CAPS: Readonly<
  Record<
    | 'api'
    | 'boxes'
    | 'images'
    | 'publicServices'
    | 'publicCredentials'
    | 'users'
    | 'volumes',
    CapName
  >
> = {
  /** Calling its API, its models, and the boxes one manages. */
  api: ownCap(CALL_CAP),
  boxes: ownCap('boxes.admin'),
  images: ownCap('images.admin'),
  publicServices: ownCap('services.public'),
  publicCredentials: ownCap('credentials.public'),
  users: ownCap('users.admin'),
  volumes: ownCap('volumes.admin'),
};

function ownCap(className: string): CapName {
  return {service: FLEET_SERVICE, class: className};
}

/** The fleet SDK, as installed beside the gateway: the service's client. */
export const FLEET_PACKAGE: string = dirname(
  createRequire(import.meta.url).resolve('@sleepymug/fleet/package.json'),
);

/** The protobuf services the gateway serves a box. */
const SERVED = [Boxes, Volumes, Images, Services, Models, Caps, Users];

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
    caps: capClassesOf(FLEET_CAPS),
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
