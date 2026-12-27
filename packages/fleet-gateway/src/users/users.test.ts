import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {mkdir, writeFile} from 'node:fs/promises';
import {dirname, join} from 'node:path';
import {test, type TestContext} from 'node:test';
import {Code, ConnectError} from '@connectrpc/connect';
import {Fleet, type FleetBox} from '@sleepymug/fleet';
import {echoService, until} from '../test.util.ts';
import {ADMIN, TestGateway, type TestBox} from '../testing.ts';

/** A gateway for a test, closed after it. */
async function opened(t: TestContext): Promise<TestGateway> {
  const gateway = await TestGateway.open();
  t.after(() => gateway.close());
  return gateway;
}

/** A client of `gateway` that says `token`, closed after the test. */
async function login(
  t: TestContext,
  gateway: TestGateway,
  token: string,
): Promise<Fleet> {
  const fleet = await Fleet.connect({address: gateway.paths.socket, token});
  t.after(() => fleet.close());
  return fleet;
}

/** A check that an error has `code`, and says `message`. */
function refusal(code: Code, message: RegExp): (error: unknown) => boolean {
  return error => {
    const refused = ConnectError.from(error);
    assert.equal(refused.code, code, String(error));
    assert.match(refused.message, message);
    return true;
  };
}

/** The names of the services `fleet` reaches, but the gateway's own. */
async function servicesOf(fleet: Fleet): Promise<string[]> {
  const services = await fleet.serviceList();
  const names = services.map(({name}) => name);
  return names.filter(name => name !== 'fleet' && name !== 'tau');
}

/** The caps `fleet`'s user holds, or its box `box`. */
async function capsOf(fleet: Fleet, box?: FleetBox): Promise<string[]> {
  const holder =
    box === undefined ? undefined : {of: {case: 'box' as const, value: box.id}};
  const {caps} = await fleet.caps.list({holder});
  return caps.map(({cap}) => cap);
}

test('the admin adds a user, who logs in with its token, and makes, lists and removes tokens of its own; one removed is refused from the next call on', async t => {
  const gateway = await opened(t);
  const {users} = gateway.fleet;
  await users.add({user: 'alice'});
  const first = await users.createToken({user: 'alice', name: 'first'});
  const alice = await login(t, gateway, first.token);
  assert.deepEqual(await capsOf(alice), ['fleet:call', 'tau:call']);

  const laptop = await alice.users.createToken({name: 'laptop'});
  const onLaptop = await login(t, gateway, laptop.token);
  assert.deepEqual(await onLaptop.list(), []);
  const {tokens} = await alice.users.listTokens({});
  assert.deepEqual(
    tokens.map(({name, createdBy}) => [name, createdBy]),
    [
      ['first', ADMIN],
      ['laptop', 'alice'],
    ],
  );
  await alice.users.removeToken({name: 'laptop'});
  await assert.rejects(
    onLaptop.list(),
    refusal(Code.Unauthenticated, /no user's token/u),
  );
  assert.deepEqual(await alice.list(), []);
  await assert.rejects(
    users.add({user: 'alice'}),
    refusal(Code.AlreadyExists, /there is a user alice/u),
  );
});

test("a user manages no user, and reaches no other's tokens; a box reaches its owner's holding fleet:users.admin alone", async t => {
  const gateway = await opened(t);
  const alice = await gateway.client('alice');
  const denied = refusal(Code.PermissionDenied, /needs fleet:users\.admin/u);
  await assert.rejects(alice.users.list({}), denied);
  await assert.rejects(alice.users.listTokens({user: ADMIN}), denied);

  const listTokens = [
    "import {Fleet} from '@sleepymug/fleet'",
    'const fleet = await Fleet.connect()',
    'const said = await fleet.users.listTokens({}).then(({tokens}) => tokens.map(({name}) => name), error => error.message)',
    'console.log(JSON.stringify(said))',
    'await fleet.close()',
  ].join('\n');
  const said = async (box: TestBox): Promise<unknown> =>
    JSON.parse(await box.run(listTokens));
  const plain = await gateway.box({grant: ['fleet:call']});
  assert.match(String(await said(plain)), /needs fleet:users\.admin/u);
  const trusted = await gateway.box({
    grant: ['fleet:call', 'fleet:users.admin'],
  });
  assert.deepEqual(await said(trusted), ['init']);
});

test("a token removed closes the tunnels its servers opened, and no other's of its user", async t => {
  const gateway = await opened(t);
  const alice = await gateway.client('alice');
  const made = await alice.users.createToken({name: 'server'});
  const server = await login(t, gateway, made.token);
  const echo = await echoService();
  await server.serve(echo);
  await alice.serve({...echo, name: 'shout'});
  assert.deepEqual(await servicesOf(alice), ['echo', 'shout']);
  await alice.users.removeToken({name: 'server'});
  await until(
    async () => (await servicesOf(alice)).length === 1,
    5000,
    'the service to be gone',
  );
  assert.deepEqual(await servicesOf(alice), ['shout']);
});

test('a user is removed once it owns no box, with its tokens, services and credentials, and its id is not taken again', async t => {
  const gateway = await opened(t);
  const {users} = gateway.fleet;
  const alice = await gateway.client('alice');
  await alice.serve(await echoService());
  const credentials = join(
    gateway.paths.models,
    'credentials',
    'users',
    'alice.json',
  );
  await mkdir(dirname(credentials), {recursive: true});
  await writeFile(credentials, '{}');
  const box = await alice.create();
  await assert.rejects(
    users.remove({user: 'alice'}),
    refusal(Code.FailedPrecondition, new RegExp(`alice owns ${box.id}`, 'u')),
  );
  await box.remove();
  await users.remove({user: 'alice'});

  await assert.rejects(
    alice.list(),
    refusal(Code.Unauthenticated, /no user's token/u),
  );
  assert.equal(existsSync(credentials), false);
  const {users: listed} = await users.list({});
  assert.deepEqual(
    listed.map(({id, admin, removedAt}) => [
      id,
      admin,
      removedAt !== undefined,
    ]),
    [
      [ADMIN, true, false],
      ['alice', false, true],
    ],
  );
  await assert.rejects(
    users.add({user: 'alice'}),
    refusal(Code.AlreadyExists, /alice was removed/u),
  );
  await assert.rejects(
    users.remove({user: ADMIN}),
    refusal(Code.FailedPrecondition, /admin is the gateway's admin/u),
  );
});

test("the admin is moved with its caps, which the one before loses, with its boxes; users, tokens, boxes and caps are a restarted gateway's", async t => {
  const gateway = await opened(t);
  const box = await gateway.fleet.create({grant: ['fleet:images.admin']});
  const bob = await gateway.client('bob');
  await gateway.fleet.users.setAdmin({user: 'bob'});

  const check = async (): Promise<void> => {
    const {users} = await bob.users.list({});
    assert.deepEqual(
      users.map(({id, admin}) => [id, admin]),
      [
        [ADMIN, false],
        ['bob', true],
      ],
    );
    assert.deepEqual(await capsOf(bob), [
      'fleet:call',
      'fleet:credentials.public',
      'fleet:images.admin',
      'fleet:services.public',
      'fleet:users.admin',
      'tau:call',
    ]);
    assert.deepEqual(await capsOf(gateway.fleet), [
      `fleet:box/${box.id}`,
      'fleet:call',
      'tau:call',
    ]);
    assert.deepEqual(await capsOf(gateway.fleet, box), ['tau:call']);
  };
  await check();
  const before = await box.info();
  await gateway.restart();
  await check();
  assert.deepEqual(await box.info(), before);
});
