import assert from 'node:assert/strict';
import {mkdir, mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {create} from '@bufbuild/protobuf';
import {FileDescriptorSetSchema} from '@bufbuild/protobuf/wkt';
import type {HandlerContext} from '@connectrpc/connect';
import {
  Agents,
  descriptors as arunDescriptors,
  routes as arunRoutes,
  Runs,
} from '@sleepymug/arun/rpc';
import {callerOf, Fleet, type ServiceKindName} from '@sleepymug/fleet';
import type {Caller} from '@sleepymug/fleet-protocol/gateway';
import {serviceTransport} from '@sleepymug/fleet-service-client';
import {createClient, type TauClient} from '@sleepymug/tau';
import {loadTau, packTau} from '@sleepymug/tau/format';
import {
  createRpcAdaptor,
  descriptors as tauDescriptors,
  routes as tauRoutes,
  Taus,
} from '@sleepymug/tau/rpc';
import {MemoryUsers} from '../auth/memory.ts';
import {TestGateway} from '../testing.ts';
import {FAKE_TRACE, FakeBackend} from './fake-backend.test.util.ts';

/** A test's gateway, and a folder of its own, both gone once it ends. */
async function opened(t: {
  after: (fn: () => Promise<void>) => void;
}): Promise<{gateway: TestGateway; dir: string}> {
  const gateway = await TestGateway.open();
  t.after(() => gateway.close());
  const dir = await mkdtemp(join(tmpdir(), 'fleet-agents-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  return {gateway, dir};
}

/** A TAU in `dir`, its prompt `prompt`, and the TAU's directory. */
async function tauAt(dir: string, prompt: string): Promise<string> {
  await mkdir(dir, {recursive: true});
  await writeFile(join(dir, 'PROMPT.md'), `${prompt}\n`);
  await writeFile(
    join(dir, 'tau.json'),
    `${JSON.stringify({description: prompt})}\n`,
  );
  return dir;
}

/**
 * A fake backend, served by `fleet` as `name`, of `kind`, its agents the TAUs
 * `agents` names, by their prompts; each caller it is told, kept in `callers`.
 */
async function backend(
  fleet: Fleet,
  dir: string,
  name: string,
  {
    kind = 'arun-backend',
    agents = {},
    isPublic = false,
  }: {
    kind?: ServiceKindName;
    agents?: Record<string, string>;
    isPublic?: boolean;
  } = {},
): Promise<{backend: FakeBackend; callers: Caller[]}> {
  const root = join(dir, name);
  await mkdir(root, {recursive: true});
  const fake = new FakeBackend(
    async (_placed, rendered) => ({ok: true, text: rendered.prompt}),
    root,
  );
  for (const [agent, prompt] of Object.entries(agents)) {
    await fake.register(
      agent,
      packTau(loadTau(await tauAt(join(root, 'taus', agent), prompt))),
    );
  }
  const callers: Caller[] = [];
  const backendOf = (ctx: HandlerContext): FakeBackend => {
    callers.push(callerOf(ctx));
    return fake;
  };
  const runner = kind === 'tau-runner';
  await fleet.serve({
    name,
    description: `The agents of ${name}.`,
    schema: runner
      ? create(FileDescriptorSetSchema, {
          file: [...arunDescriptors().file, ...tauDescriptors().file],
        })
      : arunDescriptors(),
    services: runner ? [Agents, Runs, Taus] : [Agents, Runs],
    kind,
    public: isPublic,
    routes: runner ? tauRoutes(backendOf) : arunRoutes(backendOf),
  });
  return {backend: fake, callers};
}

/** tau's client of the gateway's service `tau`, as the user of `token`. */
function tauOf(gateway: TestGateway, token = gateway.token): TauClient {
  return createClient({
    adaptors: {
      fleet: createRpcAdaptor({
        transport: serviceTransport('tau', {
          FLEET_ADDRESS: gateway.paths.socket,
          FLEET_TOKEN: token,
        }),
      }),
    },
  });
}

test("the gateway's service tau lists the agents of its arun backends and the TAUs registered with it, and runs each where its agent is, a run's id its backend's", async t => {
  const {gateway, dir} = await opened(t);
  const alpha = await backend(gateway.fleet, dir, 'alpha', {
    agents: {hello: 'Say hello.'},
  });
  const runner = await backend(gateway.fleet, dir, 'runner', {
    kind: 'tau-runner',
  });
  const tau = tauOf(gateway);

  const plan = await tauAt(join(dir, 'plan-trip'), 'Plan a trip.');
  assert.equal((await tau.register(plan, {name: 'plan'})).name, 'plan');
  assert.deepEqual(
    (await tau.agents()).map(({name, description}) => [name, description]),
    [
      ['hello', 'Say hello.'],
      ['plan', 'Plan a trip.'],
    ],
  );
  assert.equal((await tau.describe('plan')).description, 'Plan a trip.');

  assert.deepEqual(await tau.run('hello', {}), {
    result: 1,
    ok: true,
    text: 'Say hello.\n',
  });
  assert.deepEqual(await tau.run('plan', {}), {
    result: 1,
    ok: true,
    text: 'Plan a trip.\n',
  });
  const brought = await tauAt(join(dir, 'brought'), 'Bring it.');
  assert.equal((await tau.run({tau: brought}, {})).text, 'Bring it.\n');
  assert.deepEqual(
    alpha.backend.submitted.map(({agent, brought}) => [agent, brought]),
    [['hello', false]],
  );
  assert.deepEqual(
    runner.backend.submitted.map(({agent, brought}) => [agent, brought]),
    [
      ['plan', true],
      ['brought', true],
    ],
  );

  const run = await tau.start('hello', {});
  assert.match(run.id, /^fleet:alpha\/session-/u);
  const id = run.id.slice('fleet:'.length);
  assert.deepEqual(
    (await tau.runs()).filter(listed => listed.id === run.id).length,
    1,
  );
  assert.equal((await run.finish()).text, 'Say hello.\n');
  assert.equal((await run.trace()).format, FAKE_TRACE);
  await run.release();
  assert.equal(alpha.backend.released.at(-1), id.slice('alpha/'.length));
  assert.deepEqual(
    [...new Set(alpha.callers.map(({from}) => from.case))],
    ['client'],
  );

  await tau.unregister('plan');
  assert.deepEqual(
    (await tau.agents()).map(({name}) => name),
    ['hello'],
  );
});

test('a box made with tau calls the agents through it, as the box, its tau command and SDK told to', async t => {
  const {gateway, dir} = await opened(t);
  const alpha = await backend(gateway.fleet, dir, 'alpha', {
    agents: {hello: 'Say hello.'},
  });
  const box = await gateway.box({services: ['tau']});
  // The test's machine's own tau config is no box's.
  const output = await box.run(
    `process.env.TAU_CONFIG = ${JSON.stringify(join(dir, 'none.yaml'))}
const { defaultClient } = await import('@sleepymug/tau')
const tau = await defaultClient()
console.log(JSON.stringify((await tau.agents()).map(({ name }) => name)))
console.log(JSON.stringify(await tau.run('hello', {})))
`,
  );
  assert.deepEqual(
    output
      .trim()
      .split('\n')
      .map(line => JSON.parse(line) as unknown),
    [['hello'], {result: 1, ok: true, text: 'Say hello.\n'}],
  );
  const from = alpha.callers.at(-1)?.from;
  assert.equal(from?.case, 'box');
  assert.equal(from.value.id, box.id);
  assert.equal(from.value.owner, 'admin');
});

test('a user reaches the agents of its own arun backends and the public ones, and a name two sources give calls none of them', async t => {
  const users = new MemoryUsers();
  const gateway = await TestGateway.open({
    users: {authenticator: users, token: users.add('admin', 'admin')},
  });
  t.after(() => gateway.close());
  const dir = await mkdtemp(join(tmpdir(), 'fleet-agents-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  const userOf = async (id: string) => {
    const token = users.add(id);
    const fleet = await Fleet.connect({address: gateway.paths.socket, token});
    t.after(() => fleet.close());
    return {
      fleet,
      names: async () =>
        (await tauOf(gateway, token).agents()).map(({name}) => name),
      tau: tauOf(gateway, token),
    };
  };
  const alice = await userOf('alice');
  const bob = await userOf('bob');
  await backend(alice.fleet, dir, 'alpha', {agents: {hello: 'Say hello.'}});
  await backend(gateway.fleet, dir, 'shared', {
    agents: {common: 'Do the common thing.'},
    isPublic: true,
  });
  assert.deepEqual(await alice.names(), ['common', 'hello']);
  assert.deepEqual(await bob.names(), ['common']);

  await backend(bob.fleet, dir, 'beta', {
    agents: {common: 'Do it otherwise.', other: 'Do another thing.'},
  });
  assert.deepEqual(await bob.names(), ['other']);
  await assert.rejects(
    bob.tau.describe('common'),
    /common names an agent of the arun backend beta and of the arun backend shared, so it calls none of them/u,
  );
});
