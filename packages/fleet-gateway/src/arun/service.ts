/**
 * The gateway's own service, `arun` (docs/fleet-gateway/arun.md): arun's API,
 * `arun.v1.Agents` and `arun.v1.Runs`, served by arun's router in front of the
 * arun backends the caller reaches, each by its name, each call carried on as
 * from the caller, whom the gateway says in `fleet-caller-bin`, as it does for
 * any service's call. An arun backend is a service whose spec says it serves
 * both. No server may serve `arun`; its spec is staged as any service's, with
 * no package, so a box made with it has the client the gateway makes from its
 * schema, `@fleet/arun`.
 * @module @sleepymug/fleet-gateway/arun/service
 */

import {create} from '@bufbuild/protobuf';
import type {Interceptor} from '@connectrpc/connect';
import {router} from '@sleepymug/arun/router';
import {Agents, type Backend, descriptors, Runs} from '@sleepymug/arun/rpc';
import {
  ARUN_SERVICE,
  isArunBackend,
  type StageServiceRequest,
  StageServiceRequestSchema,
} from '@sleepymug/fleet-protocol/gateway';
import {connectTransport} from '@sleepymug/fleet-protocol/net';
import {HEADERS} from '@sleepymug/fleet-protocol/wire';
import type {Registration} from '../services/registrations.ts';

/** What the service is, for whoever lists the services, and a box's README. */
const DESCRIPTION =
  'Calls agents: those of the arun backends the caller reaches, each by its name, each run on the backend of its agent, its id `<backend>/<id>`.';

/** The service's spec. */
export function arunServiceRequest(): StageServiceRequest {
  return create(StageServiceRequestSchema, {
    name: ARUN_SERVICE,
    description: DESCRIPTION,
    schema: descriptors(),
    services: [Agents.typeName, Runs.typeName],
    public: true,
  });
}

/**
 * The service for one caller: arun's router in front of the arun backends of
 * those `reached` gives, asked for each call, each upstream by its service's
 * name, each call to it saying `caller` in `fleet-caller-bin`.
 */
export function arunFor(
  reached: () => readonly Registration[],
  caller: string,
): Backend {
  const told: Interceptor = next => request => {
    request.header.set(HEADERS.caller, caller);
    return next(request);
  };
  return router(async () =>
    reached()
      .filter(({spec}) => isArunBackend(spec.services))
      .map(({spec, upstream}) => ({
        name: spec.name,
        transport: connectTransport(upstream, '', [told]),
      })),
  );
}
