import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm, stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {loadClientConfig} from '@sleepymug/fleet-service-client/address';
import {FileUsers} from './auth/file.ts';
import {OPERATOR} from './caps/caps.ts';
import {init} from './init.ts';

test("init adds the operator, makes a token of its, and writes the client config, its owner's alone, which reaches the gateway as that operator; again, a token more", async t => {
  const dir = await mkdtemp(join(tmpdir(), 'fleet-init-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  const users = new FileUsers(join(dir, 'home', 'users.json'));
  const socket = join(dir, 'home', 'fleet.sock');
  const configFile = join(dir, 'config', 'fleet', 'config.yaml');
  assert.deepEqual(await init({users, user: 'ann', socket, configFile}), {
    added: true,
    tokenName: 'init',
  });
  const config = loadClientConfig(configFile);
  assert.equal(config.address, socket);
  assert.deepEqual(await users.authenticate(config.token ?? ''), {
    id: 'ann',
    grants: OPERATOR,
  });
  assert.equal((await stat(configFile)).mode & 0o777, 0o600);
  assert.equal((await stat(join(dir, 'config', 'fleet'))).mode & 0o777, 0o700);

  const other = join(dir, 'other.yaml');
  assert.deepEqual(
    await init({users, user: 'ann', socket, configFile: other}),
    {added: false, tokenName: 'init-2'},
  );
  assert.match(await readFile(other, 'utf8'), /^address: /mu);
});
