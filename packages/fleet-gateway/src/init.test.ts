import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm, stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {loadClientConfig} from '@sleepymug/fleet-service-client/address';
import {fleetPaths} from './home.ts';
import {init} from './init.ts';
import {ADMIN, TestGateway} from './testing.ts';

test("init, in a home there is none of, adds the admin, makes a token of its, and writes the client config, its owner's alone; again, a token more, of the admin there is alone", async t => {
  const dir = await mkdtemp(join(tmpdir(), 'fleet-init-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  const paths = fleetPaths(join(dir, 'home'));
  const configFile = join(dir, 'config', 'fleet', 'config.yaml');
  assert.deepEqual(await init({paths, user: 'ann', configFile}), {
    added: true,
    tokenName: 'init',
  });
  const config = loadClientConfig(configFile);
  assert.equal(config.address, paths.socket);
  assert.match(config.token ?? '', /^fleet_/u);
  assert.equal((await stat(configFile)).mode & 0o777, 0o600);
  assert.equal((await stat(join(dir, 'config', 'fleet'))).mode & 0o777, 0o700);
  assert.equal((await stat(paths.home)).mode & 0o777, 0o700);

  const other = join(dir, 'other.yaml');
  assert.deepEqual(await init({paths, user: 'ann', configFile: other}), {
    added: false,
    tokenName: 'init-2',
  });
  assert.match(await readFile(other, 'utf8'), /^address: /mu);
  await assert.rejects(
    init({paths, user: 'bob', configFile: join(dir, 'bobs.yaml')}),
    /the gateway's admin is ann: run `fleet-gateway init ann`/u,
  );
});

test('init is refused while a gateway runs in the home, and writes no config', async t => {
  const gateway = await TestGateway.open();
  t.after(() => gateway.close());
  const {paths} = gateway;
  const configFile = join(gateway.dir, 'config.yaml');
  await assert.rejects(
    init({paths, user: ADMIN, configFile}),
    /a gateway runs on this home already/u,
  );
  assert.deepEqual(loadClientConfig(configFile), {});
});
