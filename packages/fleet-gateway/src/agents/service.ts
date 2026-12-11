/**
 * The gateway's own service, `tau`, as tau's fleet adaptor names it: arun's
 * API, `arun.v1.Agents` and `arun.v1.Runs`, and tau's, `tau.v1.Taus` and
 * `tau.v1.Registry`, which the gateway serves itself (./front.ts), and no
 * server may serve. Its spec is staged as any service's, so a box is made with
 * it by its name: its package, tau, installed beside the gateway, is its
 * client, so every box made with it has `@sleepymug/tau` to import and the
 * `tau` command on its PATH, both told by its environment to call agents
 * through tau's fleet adaptor, which reaches this service.
 * @module @sleepymug/fleet-gateway/agents/service
 */

import {createRequire} from 'node:module';
import {dirname} from 'node:path';
import {create} from '@bufbuild/protobuf';
import {FileDescriptorSetSchema} from '@bufbuild/protobuf/wkt';
import {
  Agents,
  descriptors as arunDescriptors,
  Runs,
} from '@sleepymug/arun/rpc';
import {
  descriptors as tauDescriptors,
  FLEET_SERVICE,
  Registry,
  Taus,
} from '@sleepymug/tau/rpc';
import {
  ServiceKind,
  type StageServiceRequest,
  StageServiceRequestSchema,
} from '@sleepymug/fleet-protocol/gateway';
import {BOX_LAYOUT} from '@sleepymug/fleet-protocol/layout';

/** The service's name, and so its path, `/services/tau/`. */
export const TAU_SERVICE: string = FLEET_SERVICE;

/** tau, as installed beside the gateway: the service's package. */
export const TAU_PACKAGE: string = dirname(
  createRequire(import.meta.url).resolve('@sleepymug/tau/package.json'),
);

/** What the service is, for whoever lists the services, and a box's README. */
const DESCRIPTION =
  "Calls agents: those of the gateway's arun backends, by name, the TAUs registered with it, and TAUs a call brings, by their directory; each run where its agent runs.";

/** What the service's command does, for a box's README. */
const COMMANDS: Record<string, string> = {
  tau:
    'Calls an agent and waits for it, `tau run <agent> name=value name:=json …`, the agent by its name, as `tau agents` ' +
    'lists them, or a TAU by its directory, such as `./plan-trip`, a pair for each file and arg, as `tau usage <agent>` ' +
    'shows them, printing its result as JSON; or starts it, `tau start`, so that several run at once, for ' +
    '`tau finish <id> name=path …`, given where the outputs go; `tau register <dir>` keeps a TAU as an agent, by its ' +
    'name; `tau exec <script>` runs a script on its SDK; `tau --help` says the rest.',
};

/**
 * How a box's programs use the service's package, its client, for a box's
 * README; and where its TAU.md says what an agent takes and a run promises.
 */
const CLIENT =
  '`defaultClient()`, from `@sleepymug/tau`, calls agents here, as the `tau` command does, in a script written for the ' +
  'task at hand that `tau exec <script>` runs: `const tau = await defaultClient(); await tau.run(agent, call)` runs ' +
  'one and waits, giving its result, `{ result, ok, text, failure }`, the agent by its name, or `{ tau: dir }`; ' +
  '`start` gives a run, whose `finish` and `release` let several run at once. What a call is, and what a run ' +
  `promises: ${BOX_LAYOUT.services}/${FLEET_SERVICE}/TAU.md.`;

/** What a box made with the service runs `tau` through: its fleet adaptor. */
const ENV: Record<string, string> = {TAU_ADAPTOR: 'fleet'};

/** The service's spec, its package the one of digest `pkg`. */
export function tauServiceRequest(pkg: string): StageServiceRequest {
  const files = new Map(
    [...arunDescriptors().file, ...tauDescriptors().file].map(file => [
      file.name,
      file,
    ]),
  );
  return create(StageServiceRequestSchema, {
    name: TAU_SERVICE,
    description: DESCRIPTION,
    schema: create(FileDescriptorSetSchema, {file: [...files.values()]}),
    services: [Agents, Runs, Taus, Registry].map(({typeName}) => typeName),
    package: pkg,
    env: ENV,
    commands: COMMANDS,
    client: CLIENT,
    public: true,
    kind: ServiceKind.PLAIN,
  });
}
