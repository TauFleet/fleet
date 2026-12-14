import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {test} from 'node:test';
import {Code, ConnectError, type HandlerContext} from '@connectrpc/connect';
import type {Agent, ListedRun, Status} from '@sleepymug/arun';
import type {Adaptor} from '@sleepymug/arun/adaptor';
import {
  Agents,
  type Backend,
  createRpcAdaptor,
  descriptors,
  routes,
  Runs,
} from '@sleepymug/arun/rpc';
import {packResult} from '@sleepymug/arun/wire-tar';
import {callerOf, Fleet} from '@sleepymug/fleet';
import type {Caller} from '@sleepymug/fleet-protocol/gateway';
import {serviceTransport} from '@sleepymug/fleet-service-client';
import {MemoryUsers} from '../auth/memory.ts';
import {TestGateway} from '../testing.ts';

/**
 * An arun backend for the tests, whose agents take nothing, each run ending at
 * once, its text the agent's description, and whose runs are its callers'
 * alike: what the gateway does with it, not what it runs, is under test.
 */
class FakeBackend implements Backend {
  /** Who each call it took was from, as the gateway said. */
  readonly callers: Caller[] = [];
  private readonly kept = new Map<string, string>();
  private next = 0;

  constructor(private readonly named: readonly Agent[]) {}

  async agents(): Promise<readonly Agent[]> {
    return this.named;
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
    return {state: 'ended', result: 1, ok: true};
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

  async runs(): Promise<readonly ListedRun[]> {
    return [...this.kept].map(([id, agent]) => ({
      id,
      agent,
      status: {state: 'ended', result: 1, ok: true},
    }));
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

/** `fleet` serves `backend` as the arun backend `name`. */
async function serveBackend(
  fleet: Fleet,
  name: string,
  backend: FakeBackend,
  {isPublic = false}: {isPublic?: boolean} = {},
): Promise<void> {
  await fleet.serve({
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
 * gateway's service `arun`, as the user.
 */
async function opened(t: {after: (fn: () => Promise<void>) => void}) {
  const users = new MemoryUsers();
  const gateway = await TestGateway.open({
    users: {authenticator: users, token: users.add('admin', 'admin')},
  });
  t.after(() => gateway.close());
  const userOf = async (id: string) => {
    const token = users.add(id);
    const fleet = await Fleet.connect({address: gateway.paths.socket, token});
    t.after(() => fleet.close());
    const arun: Adaptor = createRpcAdaptor({
      transport: serviceTransport('arun', {
        FLEET_ADDRESS: gateway.paths.socket,
        FLEET_TOKEN: token,
      }),
    });
    return {fleet, arun};
  };
  return {gateway, userOf};
}

const NOTHING = {envelope: {files: {}, args: {}}, inputs: {}};

test("the gateway's service arun calls the agents of the arun backends a user reaches, its own by a name, else the public one, each told the user", async t => {
  const {gateway, userOf} = await opened(t);
  const alice = await userOf('alice');
  const bob = await userOf('bob');
  const alpha = new FakeBackend(agents({hello: 'Say hello.'}));
  const shared = new FakeBackend(agents({common: 'Do the common thing.'}));
  const bobs = new FakeBackend(agents({other: 'Do another thing.'}));
  await serveBackend(alice.fleet, 'alpha', alpha);
  await serveBackend(gateway.fleet, 'shared', shared, {isPublic: true});
  const names = async (arun: Adaptor) =>
    (await arun.agents()).map(({name}) => name);
  assert.deepEqual(await names(alice.arun), ['common', 'hello']);
  assert.deepEqual(await names(bob.arun), ['common']);
  // Bob's own shared is his by the name, in place of the public one.
  await serveBackend(bob.fleet, 'shared', bobs);
  assert.deepEqual(await names(bob.arun), ['other']);
  assert.deepEqual(await names(alice.arun), ['common', 'hello']);

  const id = await alice.arun.submit({agent: 'hello', ...NOTHING});
  assert.equal(id, 'alpha/run-1');
  assert.deepEqual(await alice.arun.status(id), {
    state: 'ended',
    result: 1,
    ok: true,
  });
  assert.deepEqual(await alice.arun.result(id, {}), {
    result: 1,
    report: {ok: true, text: 'Say hello.', outputs: {}},
  });
  assert.deepEqual(await alice.arun.trace(id), {
    format: 'fake',
    events: [{ran: 'hello'}],
  });
  assert.deepEqual(
    (await alice.arun.runs()).map(run => run.id),
    ['alpha/run-1'],
  );
  await alice.arun.release(id);
  assert.deepEqual(await alice.arun.runs(), []);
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

test('a box made with arun calls the agents of its owner through the client made from its schema, each backend told the box', async t => {
  const {gateway, userOf} = await opened(t);
  const alice = await userOf('alice');
  const alpha = new FakeBackend(agents({hello: 'Say hello.'}));
  await serveBackend(alice.fleet, 'alpha', alpha);
  const box = await alice.fleet.create({
    labels: {who: 'test'},
    services: ['arun'],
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
      "import { agents } from '@fleet/arun'",
      'const listed = await agents.list({})',
      'console.log(JSON.stringify(listed.agents.map(({ name }) => name)))',
    ].join('\n'),
  );
  assert.deepEqual(JSON.parse(await box.output([process.execPath, program])), [
    'hello',
  ]);
  const from = alpha.callers.at(-1)?.from;
  assert.equal(from?.case, 'box');
  assert.deepEqual(
    [from.value.id, from.value.owner, from.value.labels],
    [box.id, 'alice', {who: 'test'}],
  );
});

test("arun is the gateway's own service, which no server serves", async t => {
  const {gateway} = await opened(t);
  await assert.rejects(
    serveBackend(gateway.fleet, 'arun', new FakeBackend([]), {isPublic: true}),
    /arun is the gateway's own service, which no server serves/u,
  );
  assert.deepEqual(
    (await gateway.fleet.serviceList()).map(({name, public: isPublic}) => [
      name,
      isPublic,
    ]),
    [['arun', true]],
  );
});
