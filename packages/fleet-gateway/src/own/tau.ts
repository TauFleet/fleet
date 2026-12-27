/**
 * The gateway's own service, `tau` (docs/fleet-gateway/tau.md): tau's API,
 * `tau.v1.Agents` and `tau.v1.Runs`, served by tau's router in front of the
 * tau backends the caller reaches and holds the `call` of, each by its name,
 * each call carried on as from the caller, whom the gateway says in
 * `fleet-caller-bin`, as it does for any service's call, with the caps it
 * holds of that backend. A tau backend is a service whose spec says it
 * serves both. No server may serve `tau`; its spec is the gateway's own
 * (./index.ts), its package tau's, its client, so a box holding `tau:call`
 * has the `tau` command and tau's SDK, which call agents through tau's fleet
 * adaptor.
 * @module @sleepymug/fleet-gateway/own/tau
 */

import {createRequire} from 'node:module';
import {dirname} from 'node:path';
import {create} from '@bufbuild/protobuf';
import type {Interceptor} from '@connectrpc/connect';
import {router, type Upstream as RouterUpstream} from '@sleepymug/tau/router';
import {
  FLEET_BOX_CLIENT,
  FLEET_TAU_SERVICE as TAU_SERVICE,
} from '@sleepymug/tau/fleet';
import {type Backend, descriptors, TAU_API} from '@sleepymug/tau/rpc';
import {
  type StageServiceRequest,
  StageServiceRequestSchema,
} from '@sleepymug/fleet-protocol/gateway';
import {connectTransport, type Upstream} from '@sleepymug/fleet-protocol/net';
import {CALL_CAP, HEADERS} from '@sleepymug/fleet-protocol/wire';
import type {CapClassSpec} from '../caps/classes.ts';
import {capClassesOf} from '../services/cap-classes.ts';

/** What the service is, for whoever lists the services, and a box's README. */
const DESCRIPTION =
  'Calls agents: those of the tau backends the caller reaches, each by its name, each run on the backend of its agent, its id `<backend>/<id>`.';

/**
 * The service's classes of caps, the gateway's own: calling it, as every
 * holder may, its agents those of the tau backends whose `call` it holds.
 */
export const TAU_CAPS: readonly CapClassSpec[] = [
  {
    name: CALL_CAP,
    description:
      "Calling agents through the gateway's tau, those of the tau backends whose call is held; in a box, the command `tau` and tau's SDK.",
    defaults: {admin: true, user: true, box: true},
  },
];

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
    caps: capClassesOf(TAU_CAPS),
  });
}

/** A tau backend a caller reaches, there now or away. */
export interface TauUpstream {
  /** Its service's name. */
  readonly name: string;
  /** Where its calls go; none while it is not registered, away. */
  readonly there?: {
    readonly upstream: Upstream;
    /** The caller, as `fleet-caller-bin` says it to this backend. */
    readonly caller: string;
  };
}

/**
 * The service for one caller: tau's router in front of the tau backends
 * `reached` gives, asked for each call, each upstream by its service's name,
 * each call to one there saying its caller in `fleet-caller-bin`.
 */
export function tauFor(
  reached: () => Promise<readonly TauUpstream[]>,
): Backend {
  return router(async () => {
    const upstreams = await reached();
    return upstreams.map(routed);
  });
}

/** `upstream`, as tau's router takes it. */
function routed({name, there}: TauUpstream): RouterUpstream {
  if (there === undefined) return {name};
  const {upstream, caller} = there;
  const told: Interceptor = next => request => {
    request.header.set(HEADERS.caller, caller);
    return next(request);
  };
  return {name, transport: connectTransport(upstream, '', [told])};
}
