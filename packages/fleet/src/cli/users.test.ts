import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test, type TestContext} from 'node:test';
import {fileURLToPath} from 'node:url';
import type {MessageInitShape} from '@bufbuild/protobuf';
import {timestampFromDate} from '@bufbuild/protobuf/wkt';
import {Code, ConnectError, type ServiceImpl} from '@connectrpc/connect';
import {connectNodeAdapter} from '@connectrpc/connect-node';
import {
  Services,
  type TokenSchema,
  Users,
  type UserSchema,
} from '@sleepymug/fleet-protocol/gateway';
import {listen} from '@sleepymug/fleet-protocol/net';

/** What the command did: what it wrote, and how it exited. */
interface Ran {
  stdout: string;
  stderr: string;
  code: number | string | null | undefined;
}

/** Run the command `fleet` on `args`, its gateway at `address`. */
function runFleet(address: string, args: string[]): Promise<Ran> {
  const main = fileURLToPath(new URL('./main.js', import.meta.url));
  const env = {...process.env, FLEET_ADDRESS: address, FLEET_TOKEN: 'fleet_me'};
  return new Promise(resolve => {
    execFile(
      process.execPath,
      [main, ...args],
      {env},
      (error, stdout, stderr) => {
        resolve({stdout, stderr, code: error === null ? 0 : error.code});
      },
    );
  });
}

/** A gateway of `users` alone, for as long as the test runs: its address. */
async function gatewayOf(
  t: TestContext,
  users: Partial<ServiceImpl<typeof Users>>,
): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'fleet-users-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  const address = join(dir, 'fleet.sock');
  const answer = connectNodeAdapter({
    routes: router => {
      router.service(Services, {list: () => ({services: []})});
      router.service(Users, users);
    },
  });
  const listener = await listen(address, {request: answer});
  t.after(() => listener.close());
  return address;
}

const MADE = '2026-12-01T10:00:00.000Z';
const REMOVED = '2026-12-02T10:00:00.000Z';
const madeAt = timestampFromDate(new Date(MADE));

test('user list says who is the admin, and who is removed, as a table or JSON', async t => {
  const users: Array<MessageInitShape<typeof UserSchema>> = [
    {id: 'ann', admin: true, createdAt: madeAt},
    {id: 'bob', createdAt: madeAt},
    {
      id: 'eve',
      createdAt: madeAt,
      removedAt: timestampFromDate(new Date(REMOVED)),
    },
  ];
  const address = await gatewayOf(t, {list: () => ({users})});

  const table = await runFleet(address, ['user', 'list']);
  assert.deepEqual(table.stdout.split('\n'), [
    'USER  ADMIN    CREATED',
    `ann   admin    ${MADE}`,
    `bob   -        ${MADE}`,
    `eve   removed  ${MADE}`,
    '',
  ]);
  const json = await runFleet(address, ['user', 'list', '--json']);
  assert.deepEqual(JSON.parse(json.stdout), [
    {id: 'ann', admin: true, createdAt: MADE},
    {id: 'bob', admin: false, createdAt: MADE},
    {id: 'eve', admin: false, createdAt: MADE, removedAt: REMOVED},
  ]);
});

test('user add adds the user, then prints its first token alone on stdout, and how the user logs in with it on stderr', async t => {
  const calls: string[] = [];
  const address = await gatewayOf(t, {
    add: ({user}) => {
      calls.push(`add ${user}`);
      return {};
    },
    createToken: ({user, name}) => {
      calls.push(`token ${user} ${name}`);
      return {token: 'fleet_bobs'};
    },
  });
  const ran = await runFleet(address, ['user', 'add', 'bob']);
  assert.deepEqual(calls, ['add bob', 'token bob first']);
  assert.equal(ran.stdout, 'fleet_bobs\n');
  assert.match(ran.stderr, /bob runs `fleet login <address>` with it/u);
  assert.equal(ran.code, 0);
});

test('user add, its token not made, says that the user was added, and how to make the token', async t => {
  const address = await gatewayOf(t, {
    add: () => ({}),
    createToken: () => {
      throw new ConnectError('fleet: the disk is full', Code.Internal);
    },
  });
  const ran = await runFleet(address, ['user', 'add', 'bob']);
  assert.equal(ran.stdout, '');
  assert.match(ran.stderr, /bob was added, but .*the disk is full/u);
  assert.match(ran.stderr, /`fleet token create first --user bob`/u);
  assert.equal(ran.code, 1);
});

test('user rm goes past a user it is refused for, telling it, and user admin names the admin', async t => {
  const calls: string[] = [];
  const address = await gatewayOf(t, {
    remove: ({user}) => {
      if (user === 'ann') {
        throw new ConnectError(
          'fleet: ann owns box-0123456789abcdef',
          Code.FailedPrecondition,
        );
      }
      calls.push(`remove ${user}`);
      return {};
    },
    setAdmin: ({user}) => {
      calls.push(`admin ${user}`);
      return {};
    },
  });
  const removed = await runFleet(address, ['user', 'rm', 'ann', 'bob']);
  assert.match(removed.stderr, /ann owns box-0123456789abcdef/u);
  assert.equal(removed.code, 1);
  const made = await runFleet(address, ['user', 'admin', 'eve']);
  assert.equal(made.code, 0);
  assert.deepEqual(calls, ['remove bob', 'admin eve']);
});

test("token lists, makes and removes one's own tokens, or those of the user --user names", async t => {
  const calls: string[] = [];
  const tokens: Array<MessageInitShape<typeof TokenSchema>> = [
    {name: 'first', createdAt: madeAt, createdBy: 'ann'},
    {name: 'init', createdAt: madeAt},
  ];
  const address = await gatewayOf(t, {
    listTokens: ({user}) => {
      calls.push(`list ${user}`);
      return {tokens};
    },
    createToken: ({user, name}) => {
      calls.push(`create ${user} ${name}`);
      return {token: 'fleet_new'};
    },
    removeToken: ({user, name}) => {
      calls.push(`remove ${user} ${name}`);
      return {};
    },
  });

  const table = await runFleet(address, ['token', 'list']);
  assert.deepEqual(table.stdout.split('\n'), [
    'NAME   CREATED                   MADE BY',
    `first  ${MADE}  ann`,
    `init   ${MADE}  -`,
    '',
  ]);
  const json = await runFleet(address, [
    'token',
    'list',
    '--user',
    'bob',
    '--json',
  ]);
  assert.deepEqual(JSON.parse(json.stdout), [
    {name: 'first', createdAt: MADE, createdBy: 'ann'},
    {name: 'init', createdAt: MADE, createdBy: ''},
  ]);
  const made = await runFleet(address, ['token', 'create', 'laptop']);
  assert.equal(made.stdout, 'fleet_new\n');
  await runFleet(address, ['token', 'rm', 'laptop', 'phone', '--user', 'bob']);
  assert.deepEqual(calls, [
    'list ',
    'list bob',
    'create  laptop',
    'remove bob laptop',
    'remove bob phone',
  ]);
});
