import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {mkdir, writeFile} from 'node:fs/promises';
import {dirname, join} from 'node:path';
import {test, type TestContext} from 'node:test';
import {Code, ConnectError} from '@connectrpc/connect';
import {Fleet, type FleetBox} from '@sleepymug/fleet';
import {BoxState} from '@sleepymug/fleet-protocol/gateway';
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
      'fleet:boxes.admin',
      'fleet:call',
      'fleet:credentials.public',
      'fleet:images.admin',
      'fleet:services.public',
      'fleet:users.admin',
      'fleet:volumes.admin',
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

test("the admin lists, stops and removes a user's box, told none of its environment, but does not reach into it", async t => {
  const gateway = await opened(t);
  const alice = await gateway.client('alice');
  const box = await alice.create({env: {KEY: 'secret'}, labels: {a: 'b'}});
  await box.start();
  const {boxes} = gateway.fleet;

  assert.deepEqual((await boxes.list({})).boxes, []);
  const {boxes: every} = await boxes.list({all: true});
  assert.deepEqual(
    every.map(({id, owner, env, labels}) => ({id, owner, env, labels})),
    [{id: box.id, owner: 'alice', env: {}, labels: {a: 'b'}}],
  );
  await assert.rejects(
    gateway.fleet.box(box.id).output(['true']),
    refusal(Code.NotFound, /no box/u),
  );
  await boxes.stop({box: box.id});
  assert.equal((await box.info()).state, BoxState.STOPPED);
  await boxes.remove({box: box.id});
  assert.deepEqual(await alice.list(), []);
});

test("the admin grants a user a cap it holds, lists the user's, and revokes it, but not one of the admin's own", async t => {
  const gateway = await opened(t);
  const alice = await gateway.client('alice');
  const {caps} = gateway.fleet;
  const holder = {of: {case: 'user' as const, value: 'alice'}};
  const cap = 'fleet:images.admin';

  await caps.grant({holder, cap});
  const {caps: held} = await caps.list({holder});
  assert.deepEqual(
    held.map(each => each.cap),
    ['fleet:call', cap, 'tau:call'],
  );
  assert.deepEqual(
    held.map(each => each.cap),
    await capsOf(alice),
  );
  await assert.rejects(
    alice.caps.grant({holder, cap: 'fleet:users.admin'}),
    refusal(Code.PermissionDenied, /needs fleet:users\.admin/u),
  );
  await caps.revoke({holder, cap});
  assert.deepEqual(await capsOf(alice), ['fleet:call', 'tau:call']);

  const admin = {of: {case: 'user' as const, value: ADMIN}};
  await assert.rejects(
    caps.revoke({holder: admin, cap: 'fleet:users.admin'}),
    refusal(Code.FailedPrecondition, /caps go with being it/u),
  );
});

test("a cap the admin names for a user is of the service the user reaches, not of the admin's own by the name", async t => {
  const gateway = await opened(t);
  const alice = await gateway.client('alice');
  const echo = await echoService();
  await gateway.fleet.serve({...echo, public: true});
  await gateway.fleet.serve(echo);
  const holder = {of: {case: 'user' as const, value: 'alice'}};
  assert.ok((await capsOf(alice)).includes('echo:call'));
  await gateway.fleet.caps.revoke({holder, cap: 'echo:call'});
  assert.ok(!(await capsOf(alice)).includes('echo:call'));
  await gateway.fleet.caps.grant({holder, cap: 'echo:call'});
  assert.ok((await capsOf(alice)).includes('echo:call'));
});
