import assert from 'node:assert/strict';
import {chmod, mkdtemp, rm, writeFile} from 'node:fs/promises';
import {homedir, tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {clientConfigFile, gatewayAddress, gatewayToken} from './address.ts';

test("a client's address and token are $FLEET_ADDRESS and $FLEET_TOKEN, else its config file's, a socket's path there relative to the file, else the default address and no token", async t => {
  const dir = await mkdtemp(join(tmpdir(), 'fleet-address-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  assert.equal(
    clientConfigFile({XDG_CONFIG_HOME: dir}),
    join(dir, 'fleet', 'config.yaml'),
  );
  const file = join(dir, 'config.yaml');
  const env = {FLEET_CONFIG: file};
  assert.equal(gatewayAddress(env), join(homedir(), '.fleet', 'fleet.sock'));
  await writeFile(
    file,
    '# the gateway on this machine\naddress: run/fleet.sock\n',
  );
  assert.equal(gatewayAddress(env), join(dir, 'run', 'fleet.sock'));
  await writeFile(file, 'address: https://fleet.example:7443\n');
  assert.equal(gatewayAddress(env), 'https://fleet.example:7443');
  assert.equal(
    gatewayAddress({...env, FLEET_ADDRESS: 'http://127.0.0.1:7443'}),
    'http://127.0.0.1:7443',
  );
  assert.equal(gatewayToken(env), undefined);
  await writeFile(
    file,
    'address: https://fleet.example:7443\ntoken: fleet_mine\n',
  );
  await chmod(file, 0o600);
  assert.equal(gatewayToken(env), 'fleet_mine');
  assert.equal(
    gatewayToken({...env, FLEET_TOKEN: 'fleet_secret'}),
    'fleet_secret',
  );
});
