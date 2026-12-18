/**
 * The gateway's own service, `tau` (docs/fleet-gateway/tau.md): tau's API,
 * `tau.v1.Agents` and `tau.v1.Runs`, served by tau's router in front of the
 * tau backends among the services the caller holds, each by its name, each
 * call carried on as from the caller, whom the gateway says in
 * `fleet-caller-bin`, as it does for any service's call. A tau backend is a
 * service whose spec says it serves both. No server may serve `tau`; its spec
 * is the gateway's own (./index.ts), its package tau's, its client, so a box
 * made with it has the `tau` command and tau's SDK, which call agents through
 * tau's fleet adaptor; it holds, granted none, the router and the tau
 * backends its maker holds (docs/fleet-gateway/caps.md).
 * @module @sleepymug/fleet-gateway/own/tau
 */

import {createRequire} from 'node:module';
import {dirname} from 'node:path';
import {create} from '@bufbuild/protobuf';
import type {Interceptor} from '@connectrpc/connect';
import {router} from '@sleepymug/tau/router';
import {
  FLEET_BOX_CLIENT,
  FLEET_TAU_SERVICE as TAU_SERVICE,
} from '@sleepymug/tau/fleet';
import {
  type Backend,
  descriptors,
  isTauBackend,
  TAU_API,
} from '@sleepymug/tau/rpc';
import {
  type StageServiceRequest,
  StageServiceRequestSchema,
} from '@sleepymug/fleet-protocol/gateway';
import {connectTransport} from '@sleepymug/fleet-protocol/net';
import {HEADERS} from '@sleepymug/fleet-protocol/wire';
import type {Access} from '../caps/access.ts';
import type {Registration} from '../services/registrations.ts';

/** What the service is, for whoever lists the services, and a box's README. */
const DESCRIPTION =
  'Calls agents: those of the tau backends among the services the caller holds, each by its name, each run on the backend of its agent, its id `<backend>/<id>`.';

/** tau's package, as installed beside the gateway: the service's client. */
export const TAU_PACKAGE: string = dirname(
  createRequire(import.meta.url).resolve('@sleepymug/tau/package.json'),
);

/** The service's spec, its package's digest `pkg`. */
export function tauServiceRequest(pkg: string): StageServiceRequest {
  return create(StageServiceRequestSchema, {
    name: TAU_SERVICE,
    description: DESCRIPTION,
    schema: descriptors(),
    services: [...TAU_API],
    package: pkg,
    env: {...FLEET_BOX_CLIENT.env},
    commands: {...FLEET_BOX_CLIENT.commands},
    client: FLEET_BOX_CLIENT.client,
    public: true,
  });
}

/**
 * What a box made with the service is granted by default: the router, and
 * each tau backend its maker holds, whose agents it calls.
 */
export function tauGrants(maker: Access): string[] {
  return [
    'tau',
    ...maker
      .services()
      .filter(({spec}) => isTauBackend(spec.services))
      .map(({spec}) => `service:${spec.name}`),
  ];
}

/**
 * The service for one caller: tau's router in front of the tau backends of
 * those `reached` gives, asked for each call, each upstream by its service's
 * name, each call to it saying `caller` in `fleet-caller-bin`.
 */
export function tauFor(
  reached: () => readonly Registration[],
  caller: string,
): Backend {
  const told: Interceptor = next => request => {
    request.header.set(HEADERS.caller, caller);
    return next(request);
  };
  return router(async () =>
    reached()
      .filter(({spec}) => isTauBackend(spec.services))
      .map(({spec, upstream}) => ({
        name: spec.name,
        transport: connectTransport(upstream, '', [told]),
      })),
  );
}
