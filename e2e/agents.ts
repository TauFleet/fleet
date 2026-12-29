/** A service of agents, for the browser tests. */

import {Code, ConnectError} from '@connectrpc/connect';
import type {ServiceDefinition} from '@sleepymug/fleet';
import {type Backend, descriptors, routes, TAU_API} from '@sleepymug/tau/rpc';

/**
 * The service `poets`, of one agent, with one run, `run-1`, which failed, until
 * it is released, and is then in `released`.
 */
export function agentService(released: string[]): ServiceDefinition {
  const unused = (): never => {
    throw new ConnectError('not of this test', Code.Unimplemented);
  };
  const agent = {name: 'poet', description: 'Writes a poem.', files: {}};
  const status = {
    state: 'ended',
    result: 1,
    ok: false,
    failure: 'out of ink',
  } as const;
  const backend: Backend = {
    agents: async () => ({agents: [agent]}),
    runs: async () => ({
      runs: released.length > 0 ? [] : [{id: 'run-1', agent: 'poet', status}],
    }),
    status: async () => status,
    trace: async () => ({format: 'poem-trace', events: [{said: 'a line'}]}),
    release: async (id: string) => {
      released.push(id);
    },
    describe: unused,
    submit: unused,
    result: unused,
  };
  return {
    name: 'poets',
    description: 'Poets, to call.',
    schema: descriptors(),
    services: TAU_API,
    routes: routes(() => backend),
  };
}
