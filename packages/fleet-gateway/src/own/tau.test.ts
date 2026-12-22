import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {test} from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';
import {Code, ConnectError, type HandlerContext} from '@connectrpc/connect';
import type {Agent, ListedRun, Status} from '@sleepymug/tau/api';
import {createClient} from '@sleepymug/tau';
import type {Adaptor} from '@sleepymug/tau/adaptor';
import {
  Agents,
  type Backend,
  createRpcAdaptor,
  descriptors,
  routes,
  Runs,
} from '@sleepymug/tau/rpc';
import {packResult} from '@sleepymug/tau/wire-tar';
import {callerOf, Fleet, type Registration} from '@sleepymug/fleet';
import type {Caller} from '@sleepymug/fleet-protocol/gateway';
import {serviceTransport} from '@sleepymug/fleet-service-client';
import {MemoryUsers} from '../auth/memory.ts';
import {TestGateway} from '../testing.ts';

/**
 * A tau backend for the tests, whose agents take nothing, each run ending at
 * once, its text the agent's description, and whose runs are its callers'
 * alike: what the gateway does with it, not what it runs, is under test.
 */
class FakeBackend implements Backend {
  /** Who each call it took was from, as the gateway said. */
  readonly callers: Caller[] = [];
  /** Whether its runs are running still. */
  running = false;
  /** How many times a run's status was asked. */
  asked = 0;
  private readonly kept = new Map<string, string>();
  private next = 0;

  constructor(private readonly named: readonly Agent[]) {}

  async agents(): Promise<{agents: readonly Agent[]}> {
    return {agents: this.named};
  }

  async describe(name: string): Promise<Agent> {
    return this.agentNamed(name);
  }

  async submit(
    call: AsyncIterable<Uint8Array>,
    {agent}: {readonly agent: string},
  ): Promise<string> {
    this.agentNamed(agent);
    for await (const _ of call) {
      // The call takes nothing: it is read through.
    }
    const id = `run-${++this.next}`;
    this.kept.set(id, agent);
    return id;
  }

  async status(id: string): Promise<Status> {
    this.runOf(id);
    this.asked++;
    return this.running
      ? {state: 'running'}
      : {state: 'ended', result: 1, ok: true};
  }

  async result(id: string): ReturnType<Backend['result']> {
    const text = this.agentNamed(this.runOf(id)).description ?? '';
    return {result: 1, archive: packResult({ok: true, text, outputs: {}}, {})};
  }

  async trace(id: string) {
    return {format: 'fake', events: [{ran: this.runOf(id)}]};
  }

  async release(id: string): Promise<void> {
    this.runOf(id);
    this.kept.delete(id);
  }

  async runs(): Promise<{runs: readonly ListedRun[]}> {
    const runs = [...this.kept].map(([id, agent]): ListedRun => ({
      id,
      agent,
      status: {state: 'ended', result: 1, ok: true},
    }));
    return {runs};
  }

  /** Its routes, each call's caller kept. */
  routes() {
    return routes((ctx: HandlerContext) => {
      this.callers.push(callerOf(ctx));
      return this;
    });
  }

  private agentNamed(name: string): Agent {
    const agent = this.named.find(agent => agent.name === name);
    if (agent === undefined) {
      throw new ConnectError(`no agent ${name}`, Code.NotFound);
    }
    return agent;
  }

  private runOf(id: string): string {
    const agent = this.kept.get(id);
    if (agent === undefined) {
      throw new ConnectError(`no run ${id}`, Code.NotFound);
    }
    return agent;
  }
}

/** Agents of `descriptions`, by name, each taking nothing. */
function agents(descriptions: Record<string, string>): Agent[] {
  return Object.entries(descriptions).map(([name, description]) => ({
    name,
    description,
    files: {},
  }));
}

/** `fleet` serves `backend` as the tau backend `name`. */
async function serveBackend(
  fleet: Fleet,
  name: string,
  backend: FakeBackend,
  {isPublic = false}: {isPublic?: boolean} = {},
): Promise<Registration> {
  return await fleet.serve({
    name,
    description: `The agents of ${name}.`,
    schema: descriptors(),
    services: [Agents, Runs],
    public: isPublic,
    routes: backend.routes(),
  });
}

/**
 * A gateway whose users are in memory, the admin's client `admin`, and
 * `userOf`, which adds a user, giving its client and the rpc adaptor to the
 * gateway's service `tau`, as the user.
 */
async function opened(t: {after: (fn: () => Promise<void>) => void}) {
  const users = new MemoryUsers();
  const gateway = await TestGateway.open({
    users: {authenticator: users, token: users.add('admin', true)},
  });
  t.after(() => gateway.close());
  const userOf = async (id: string) => {
    const token = users.add(id);
    const fleet = await Fleet.connect({address: gateway.paths.socket, token});
    t.after(() => fleet.close());
    const tau: Adaptor = createRpcAdaptor({
      transport: serviceTransport('tau', {
        FLEET_ADDRESS: gateway.paths.socket,
        FLEET_TOKEN: token,
      }),
    });
    return {fleet, tau};
  };
  return {gateway, userOf};
}

const NOTHING = {envelope: {files: {}, args: {}}, inputs: {}};

test("the gateway's service tau calls the agents of the tau backends a user reaches, its own by a name, else the public one, each told the user", async t => {
  const {gateway, userOf} = await opened(t);
  const alice = await userOf('alice');
  const bob = await userOf('bob');
  const alpha = new FakeBackend(agents({hello: 'Say hello.'}));
  const shared = new FakeBackend(agents({common: 'Do the common thing.'}));
  const bobs = new FakeBackend(agents({other: 'Do another thing.'}));
  await serveBackend(alice.fleet, 'alpha', alpha);
  await serveBackend(gateway.fleet, 'shared', shared, {isPublic: true});
  const names = async (tau: Adaptor) =>
    (await tau.agents()).agents.map(({name}) => name);
  assert.deepEqual(await names(alice.tau), ['common', 'hello']);
  assert.deepEqual(await names(bob.tau), ['common']);
  // Bob's own shared is his by the name, in place of the public one.
  await serveBackend(bob.fleet, 'shared', bobs);
  assert.deepEqual(await names(bob.tau), ['other']);
  assert.deepEqual(await names(alice.tau), ['common', 'hello']);

  const id = await alice.tau.submit({agent: 'hello', ...NOTHING});
  assert.equal(id, 'alpha/run-1');
  assert.deepEqual(await alice.tau.status(id), {
    state: 'ended',
    result: 1,
    ok: true,
  });
  assert.deepEqual(await alice.tau.result(id, {}), {
    result: 1,
    report: {ok: true, text: 'Say hello.', outputs: {}},
  });
  assert.deepEqual(await alice.tau.trace(id), {
    format: 'fake',
    events: [{ran: 'hello'}],
  });
  assert.deepEqual(
    (await alice.tau.runs()).runs.map(run => run.id),
    ['alpha/run-1'],
  );
  await alice.tau.release(id);
  assert.deepEqual(await alice.tau.runs(), {runs: [], missing: []});
  const users = (backend: FakeBackend) => [
    ...new Set(
      backend.callers.map(({from}) =>
        from.case === 'client' ? from.value.user : from.case,
      ),
    ),
  ];
  assert.deepEqual(users(alpha), ['alice']);
  assert.deepEqual(users(bobs), ['bob']);
});

test("a box holding tau's call has tau's command and SDK, which call the agents of its owner's backends whose call it holds, through tau's fleet adaptor, each backend told the box and its caps", async t => {
  const {gateway, userOf} = await opened(t);
  const alice = await userOf('alice');
  const alpha = new FakeBackend(agents({hello: 'Say hello.'}));
  await serveBackend(alice.fleet, 'alpha', alpha);
  await serveBackend(
    alice.fleet,
    'beta',
    new FakeBackend(agents({bye: 'Say bye.'})),
  );
  const box = await alice.fleet.create({
    labels: {who: 'test'},
    revoke: ['beta:call'],
  });
  await box.start();
  const program = join(
    gateway.driver.root(box.id),
    'fleet',
    'programs',
    'agents.mjs',
  );
  await writeFile(
    program,
    [
      "import { defaultClient } from '@sleepymug/tau'",
      'const tau = await defaultClient()',
      'const listed = await tau.agents()',
      'console.log(JSON.stringify([tau.adaptor, ...listed.agents.map(({ name }) => name)]))',
    ].join('\n'),
  );
  assert.deepEqual(JSON.parse(await box.output([process.execPath, program])), [
    'fleet',
    'hello',
  ]);
  assert.match(await box.output(['tau', 'agents']), /^hello\b/mu);
  const from = alpha.callers.at(-1)?.from;
  assert.equal(from?.case, 'box');
  assert.deepEqual(
    [from.value.id, from.value.owner, from.value.labels],
    [box.id, 'alice', {who: 'test'}],
  );
  assert.deepEqual(alpha.callers.at(-1)?.caps, ['call']);
});

test("tau and fleet are the gateway's own services, which no server serves, listed with their packages' commands", async t => {
  const {gateway} = await opened(t);
  await assert.rejects(
    serveBackend(gateway.fleet, 'tau', new FakeBackend([]), {isPublic: true}),
    /tau is the gateway's own service, which no server serves/u,
  );
  assert.deepEqual(
    (await gateway.fleet.serviceList()).map(
      ({name, public: isPublic, commands, env}) => [
        name,
        isPublic,
        commands.map(({name}) => name),
        env,
      ],
    ),
    [
      ['fleet', true, ['fleet', 'protoc-gen-fleet'], {}],
      ['tau', true, ['tau'], {TAU_ADAPTOR: 'fleet'}],
    ],
  );
});

test("a run is waited for while the gateway restarts, and while its backend's server is away", async t => {
  const {gateway, userOf} = await opened(t);
  const alice = await userOf('alice');
  const alpha = new FakeBackend(agents({hello: 'Say hello.'}));
  alpha.running = true;
  const server = await serveBackend(alice.fleet, 'alpha', alpha);
  const lost: string[] = [];
  const waiting = createClient({adaptors: {fleet: alice.tau}}).run(
    'hello',
    {files: {}, args: {}},
    {unreachable: ({message}) => lost.push(message)},
  );
  const asked = async (): Promise<void> => {
    const before = alpha.asked;
    while (alpha.asked < before + 2) {
      await delay(10);
    }
  };
  await asked();
  await gateway.restart();
  // Asked again, once its server registered again.
  await asked();
  await server.close();
  const away = lost.length;
  while (lost.length === away) {
    await delay(10);
  }
  assert.match(lost.at(-1) ?? '', /^the upstream alpha, .* not there now$/u);
  assert.deepEqual(await alice.tau.runs(), {
    runs: [],
    missing: ['the runs of the upstream alpha: it is not there now'],
  });
  alpha.running = false;
  await serveBackend(alice.fleet, 'alpha', alpha);
  assert.deepEqual(await waiting, {result: 1, ok: true, text: 'Say hello.'});
  assert.deepEqual(await alice.tau.runs(), {runs: [], missing: []});
});
