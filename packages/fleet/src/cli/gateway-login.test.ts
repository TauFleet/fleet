import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm, stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {Code, ConnectError} from '@connectrpc/connect';
import {connectNodeAdapter} from '@connectrpc/connect-node';
import {Services} from '@sleepymug/fleet-protocol/gateway';
import {listen} from '@sleepymug/fleet-protocol/net';
import {loadClientConfig} from '@sleepymug/fleet-service-client/address';
import {FleetUnreachable} from '../errors.ts';
import {loginTo} from './gateway-login.ts';

test("login writes the address, a socket's from the working directory, and the token, its owner's alone, once the gateway answers to the token, in place of what the config said", async t => {
  const dir = await mkdtemp(join(tmpdir(), 'fleet-login-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  // A gateway that knows one user's token alone.
  const answer = connectNodeAdapter({
    routes: router => {
      router.service(Services, {
        list: (_request, context) => {
          if (
            context.requestHeader.get('authorization') !== 'Bearer fleet_ann'
          ) {
            throw new ConnectError('fleet: no user', Code.Unauthenticated);
          }
          return {services: []};
        },
      });
    },
  });
  const listener = await listen(join(dir, 'fleet.sock'), {request: answer});
  t.after(() => listener.close());
  const configFile = join(dir, 'config', 'fleet', 'config.yaml');

  assert.equal(
    await loginTo({
      address: 'fleet.sock',
      token: ' fleet_ann\n',
      configFile,
      cwd: dir,
    }),
    join(dir, 'fleet.sock'),
  );
  assert.deepEqual(loadClientConfig(configFile), {
    address: join(dir, 'fleet.sock'),
    token: 'fleet_ann',
  });
  assert.equal((await stat(configFile)).mode & 0o777, 0o600);
  assert.equal((await stat(join(dir, 'config', 'fleet'))).mode & 0o777, 0o700);

  await assert.rejects(
    loginTo({
      address: join(dir, 'fleet.sock'),
      token: 'fleet_bob',
      configFile,
      cwd: dir,
    }),
    (error: unknown) =>
      error instanceof ConnectError && error.code === Code.Unauthenticated,
  );
  await assert.rejects(
    loginTo({
      address: join(dir, 'none.sock'),
      token: 'fleet_ann',
      configFile,
      cwd: dir,
    }),
    FleetUnreachable,
  );
  // What the config said stays as it was.
  assert.equal(
    await readFile(configFile, 'utf8'),
    `address: ${join(dir, 'fleet.sock')}\ntoken: fleet_ann\n`,
  );
});
