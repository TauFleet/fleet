/**
 * The gateway's service `tau`, as one caller reaches it: tau's `TauBackend`,
 * which tau's routes serve (../api/agents.ts), its agents those of the arun
 * backends the caller reaches and the TAUs registered with the gateway, each
 * call carried on to the backend it is for, over the backend's tunnel, as
 * from the caller, whom the gateway says in `fleet-caller-bin`, as it does for
 * any service's call.
 *
 * - The agents are one list, by name. A name that more than one source gives
 *   calls none of them: the list leaves it out, and describing or running it
 *   is refused, saying whose it is.
 * - A run of a TAU registered here goes to the TAU runner, with the TAU; so
 *   does a run of a TAU a call brings.
 * - A run's id is the backend's name and its own id there, `<backend>/<id>`,
 *   so that each call on a run goes to the backend that runs it, the one the
 *   name resolves to for the caller, and the gateway keeps nothing of runs.
 * @module @sleepymug/fleet-gateway/agents/front
 */

import {toJson} from '@bufbuild/protobuf';
import {ValueSchema} from '@bufbuild/protobuf/wkt';
import {
  type CallOptions,
  Code,
  ConnectError,
  createClient,
} from '@connectrpc/connect';
import {
  type Agent,
  checkAgent,
  type ListedRun,
  readStatus,
  readTrace,
  type Status,
  type Trace,
} from '@sleepymug/arun';
import {agentJson, Agents, Runs, statusJson} from '@sleepymug/arun/rpc';
import {describeTau, packTau, type Tau} from '@sleepymug/tau/format';
import {type TauBackend, Taus} from '@sleepymug/tau/rpc';
import {connectTransport} from '@sleepymug/fleet-protocol/net';
import {HEADERS} from '@sleepymug/fleet-protocol/wire';
import type {Registration} from '../services/registrations.ts';
import {messageOf} from '../util/error.ts';
import type {TauStore} from './taus.ts';

/** What the service `tau` is for one caller. */
export interface FrontDeps {
  /** The arun backends the caller reaches, TAU runners among them. */
  readonly backends: readonly Registration[];
  /** The TAU runner the caller reaches, if one is registered. */
  readonly runner: Registration | undefined;
  /** The TAUs registered with the gateway. */
  readonly taus: TauStore;
  /** Who calls, as `fleet-caller-bin` says it to a backend. */
  readonly caller: string;
}

/** Where an agent is: a backend's, or a TAU registered here. */
type Source =
  | {readonly backend: Registration; readonly agent: Agent}
  | {readonly tau: Tau; readonly agent: Agent};

/** The service `tau`, as the caller `deps` says reaches it. */
export function agentFront({
  backends,
  runner,
  taus,
  caller,
}: FrontDeps): TauBackend {
  const options = (signal?: AbortSignal): CallOptions => ({
    headers: {[HEADERS.caller]: caller},
    ...(signal === undefined ? {} : {signal}),
  });
  const clients = (backend: Registration) => {
    const transport = connectTransport(backend.upstream);
    return {
      agents: createClient(Agents, transport),
      runs: createClient(Runs, transport),
      taus: createClient(Taus, transport),
    };
  };

  /** Every agent of each backend, and every TAU registered here. */
  const everyAgent = async (signal: AbortSignal): Promise<Source[]> => {
    const listed = await Promise.all(
      backends.map(async backend => {
        const {agents} = await clients(backend).agents.list(
          {},
          options(signal),
        );
        return agents.map(message => ({
          backend,
          agent: described(backend, agentJson(message)),
        }));
      }),
    );
    const kept = (await taus.names()).flatMap(name => {
      const tau = taus.find(name);
      return tau === undefined ? [] : [{tau, agent: describeTau(tau, name)}];
    });
    return [...listed.flat(), ...kept];
  };

  /** Where the agent `name` is: each source that has it. */
  const sourcesOf = async (
    name: string,
    signal: AbortSignal,
    {kept = true}: {kept?: boolean} = {},
  ): Promise<Source[]> => {
    const found = await Promise.all(
      backends.map(async (backend): Promise<Source[]> => {
        try {
          const {agent} = await clients(backend).agents.describe(
            {name},
            options(signal),
          );
          const description = described(
            backend,
            agent === undefined ? undefined : agentJson(agent),
          );
          if (description.name !== name) {
            throw broke(
              backend,
              `asked for ${name}, it described ${description.name}`,
            );
          }
          return [{backend, agent: description}];
        } catch (error) {
          if (error instanceof ConnectError && error.code === Code.NotFound) {
            return [];
          }
          throw error;
        }
      }),
    );
    const tau = kept ? taus.find(name) : undefined;
    return [
      ...found.flat(),
      ...(tau === undefined ? [] : [{tau, agent: describeTau(tau, name)}]),
    ];
  };

  /** The one source of the agent `name`. */
  const sourceOf = async (
    name: string,
    signal: AbortSignal,
  ): Promise<Source> => {
    const sources = await sourcesOf(name, signal);
    if (sources.length === 0) {
      throw new ConnectError(`fleet: no agent ${name}`, Code.NotFound);
    }
    if (sources.length > 1) {
      throw new ConnectError(
        `fleet: ${name} names an agent of ${sources.map(whose).join(' and of ')}, so it calls none of them`,
        Code.FailedPrecondition,
      );
    }
    return sources[0] as Source;
  };

  /** The TAU runner, which runs TAUs. */
  const theRunner = (what: string): Registration => {
    if (runner === undefined) {
      throw new ConnectError(
        `fleet: no TAU runner is registered, which ${what}`,
        Code.FailedPrecondition,
      );
    }
    return runner;
  };

  /** Run the TAU `tau` carries on `on`, as the agent `start.agent`. */
  const runTau = async (
    on: Registration,
    tau: AsyncIterable<Uint8Array>,
    call: AsyncIterable<Uint8Array>,
    start: {readonly agent: string; readonly project?: string},
    signal: AbortSignal,
  ): Promise<string> => {
    async function* requests() {
      yield {request: {case: 'start' as const, value: start}};
      for await (const chunk of tau) {
        yield {request: {case: 'tau' as const, value: chunk}};
      }
      for await (const chunk of call) {
        yield {request: {case: 'call' as const, value: chunk}};
      }
    }
    const {id} = await clients(on).taus.submit(requests(), options(signal));
    return runId(on, id);
  };

  /** The backend that runs the run `id`, and its id there. */
  const runOf = (id: string): {backend: Registration; id: string} => {
    const at = id.indexOf('/');
    const backend =
      at > 0
        ? backends.find(({spec}) => spec.name === id.slice(0, at))
        : undefined;
    if (backend === undefined) {
      throw new ConnectError(`fleet: no run ${id}`, Code.NotFound);
    }
    return {backend, id: id.slice(at + 1)};
  };

  return {
    async agents(signal) {
      const all = await everyAgent(signal);
      const count = new Map<string, number>();
      for (const {agent} of all) {
        count.set(agent.name, (count.get(agent.name) ?? 0) + 1);
      }
      return all
        .filter(({agent}) => count.get(agent.name) === 1)
        .map(({agent}) => agent)
        .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    },

    async describe(name, signal) {
      return (await sourceOf(name, signal)).agent;
    },

    async submit(call, start, signal) {
      const source = await sourceOf(start.agent, signal);
      if ('tau' in source) {
        return await runTau(
          theRunner(`runs the TAU ${start.agent}`),
          packTau(source.tau),
          call,
          start,
          signal,
        );
      }
      async function* requests() {
        yield {request: {case: 'start' as const, value: start}};
        for await (const chunk of call) {
          yield {request: {case: 'chunk' as const, value: chunk}};
        }
      }
      const {id} = await clients(source.backend).runs.submit(
        requests(),
        options(signal),
      );
      return runId(source.backend, id);
    },

    async submitTau(tau, call, start, signal) {
      return await runTau(
        theRunner('runs the TAU a call brings'),
        tau,
        call,
        start,
        signal,
      );
    },

    async status(id, signal) {
      const run = runOf(id);
      const {state} = await clients(run.backend).runs.status(
        {id: run.id},
        options(signal),
      );
      return checked(run.backend, () => readStatus(statusJson(state)));
    },

    async result(id, signal) {
      const run = runOf(id);
      const responses = clients(run.backend)
        .runs.result({id: run.id}, options(signal))
        [Symbol.asyncIterator]();
      const first = await responses.next();
      if (first.done === true || first.value.response.case !== 'result') {
        throw broke(run.backend, `the result of ${id} came without its number`);
      }
      const backend = run.backend;
      async function* archive(): AsyncGenerator<Uint8Array> {
        for (
          let next = await responses.next();
          next.done !== true;
          next = await responses.next()
        ) {
          if (next.value.response.case !== 'chunk') {
            throw broke(backend, `the result of ${id} gave its number twice`);
          }
          yield next.value.response.value;
        }
      }
      return {result: first.value.response.value, archive: archive()};
    },

    async trace(id, signal): Promise<Trace> {
      const run = runOf(id);
      const {format, events} = await clients(run.backend).runs.trace(
        {id: run.id},
        options(signal),
      );
      return checked(run.backend, () =>
        readTrace({
          format,
          events: events.map(event => toJson(ValueSchema, event)),
        }),
      );
    },

    async release(id) {
      const run = runOf(id);
      await clients(run.backend).runs.release({id: run.id}, options());
    },

    async runs(signal): Promise<ListedRun[]> {
      const listed = await Promise.all(
        backends.map(async backend => {
          const {runs} = await clients(backend).runs.list({}, options(signal));
          return runs.map((run): ListedRun => ({
            id: runId(backend, run.id),
            agent: run.agent,
            status: checked(backend, (): Status =>
              readStatus(statusJson(run.state)),
            ),
          }));
        }),
      );
      return listed.flat();
    },

    async register(name, tau, signal) {
      const taken = await sourcesOf(name, signal, {kept: false});
      if (taken.length > 0) {
        throw new ConnectError(
          `fleet: ${name} names an agent of ${taken.map(whose).join(' and of ')} already`,
          Code.AlreadyExists,
        );
      }
      await taus.register(name, tau);
    },

    async unregister(name) {
      await taus.unregister(name);
    },
  };
}

/** A run's id, as the gateway gives it: its backend's name, and its own. */
function runId(backend: Registration, id: string): string {
  return `${backend.spec.name}/${id}`;
}

/** Whose an agent is, as a refusal says it. */
function whose(source: Source): string {
  return 'backend' in source
    ? `the arun backend ${source.backend.spec.name}`
    : 'a TAU registered with the gateway';
}

/** A description `backend` gave, checked. */
function described(backend: Registration, json: unknown): Agent {
  if (json === undefined) {
    throw broke(backend, 'it described an agent as nothing');
  }
  return checked(backend, () => checkAgent(json));
}

/** What `read` gives of what `backend` said, checked as it reads it. */
function checked<T>(backend: Registration, read: () => T): T {
  try {
    return read();
  } catch (error) {
    throw broke(backend, messageOf(error));
  }
}

/** A failure: `backend` broke arun's protocol, as `problem` says. */
function broke(backend: Registration, problem: string): ConnectError {
  return new ConnectError(
    `fleet: the arun backend ${backend.spec.name} broke arun's protocol: ${problem}`,
    Code.Internal,
  );
}
