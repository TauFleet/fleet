import assert from 'node:assert/strict';
import {homedir, tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {serviceAddress} from './index.ts';

test("a program reaches the services on its box's socket, as the helper names it, or elsewhere at the gateway's address, with its token", () => {
  assert.deepEqual(
    serviceAddress({
      FLEET_SERVICES_SOCKET: '/run/fleet/box/services.sock',
      FLEET_TOKEN: 'fleet_secret',
    }),
    {address: '/run/fleet/box/services.sock'},
  );
  assert.deepEqual(serviceAddress({FLEET_ADDRESS: '/srv/fleet.sock'}), {
    address: '/srv/fleet.sock',
  });
  assert.deepEqual(
    serviceAddress({
      FLEET_ADDRESS: 'https://fleet.example:7443',
      FLEET_TOKEN: 'fleet_secret',
    }),
    {address: 'https://fleet.example:7443', token: 'fleet_secret'},
  );
  // No config file, whatever this machine's client has.
  assert.deepEqual(
    serviceAddress({FLEET_CONFIG: join(tmpdir(), 'fleet-no-config.yaml')}),
    {address: join(homedir(), '.fleet', 'fleet.sock')},
  );
});
