import assert from 'node:assert/strict';
import {chmod, mkdtemp, rm, writeFile} from 'node:fs/promises';
import {homedir, tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {clientConfigFile, gatewayAddress} from './address.ts';

test("a client's address and token are one pair: $FLEET_ADDRESS with $FLEET_TOKEN, else its config file's, a socket's path there relative to the file, $FLEET_TOKEN in place of its token, else the default address", async t => {
  const dir = await mkdtemp(join(tmpdir(), 'fleet-address-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  assert.equal(
    clientConfigFile({XDG_CONFIG_HOME: dir}),
    join(dir, 'fleet', 'config.yaml'),
  );
  const file = join(dir, 'config.yaml');
  const env = {FLEET_CONFIG: file};
  assert.deepEqual(gatewayAddress(env), {
    address: join(homedir(), '.fleet', 'fleet.sock'),
  });
  await writeFile(
    file,
    '# the gateway on this machine\naddress: run/fleet.sock\n',
  );
  assert.deepEqual(gatewayAddress(env), {
    address: join(dir, 'run', 'fleet.sock'),
  });
  await writeFile(
    file,
    'address: https://fleet.example:10000\ntoken: fleet_mine\n',
  );
  await chmod(file, 0o600);
  assert.deepEqual(gatewayAddress(env), {
    address: 'https://fleet.example:10000',
    token: 'fleet_mine',
  });
  assert.deepEqual(gatewayAddress({...env, FLEET_TOKEN: 'fleet_secret'}), {
    address: 'https://fleet.example:10000',
    token: 'fleet_secret',
  });
  // An address of its own takes the token said with it alone.
  assert.deepEqual(
    gatewayAddress({...env, FLEET_ADDRESS: 'http://127.0.0.1:10000'}),
    {address: 'http://127.0.0.1:10000'},
  );
  assert.deepEqual(
    gatewayAddress({
      ...env,
      FLEET_ADDRESS: 'http://127.0.0.1:10000',
      FLEET_TOKEN: 'fleet_secret',
    }),
    {address: 'http://127.0.0.1:10000', token: 'fleet_secret'},
  );
});
