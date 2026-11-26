import assert from 'node:assert/strict';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {serviceSocket} from './index.ts';

test("a program reaches the services on its box's socket, as the helper names it, or elsewhere at the gateway's address", () => {
  assert.equal(
    serviceSocket({FLEET_SERVICES_SOCKET: '/run/fleet/box/services.sock'}),
    '/run/fleet/box/services.sock',
  );
  assert.equal(
    serviceSocket({FLEET_SOCKET: '/srv/fleet.sock'}),
    '/srv/fleet.sock',
  );
  assert.equal(serviceSocket({}), join(homedir(), '.fleet', 'fleet.sock'));
});
