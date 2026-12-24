import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {test} from 'node:test';
import {dial} from '@sleepymug/fleet-protocol/net';
import {serving} from '../test.util.ts';
import {serve} from './server.ts';

test('a gateway that cannot serve its boxes leaves no other socket served', async t => {
  const {dir, gateway} = await serving(t);
  const clients = join(dir, 'other.sock');
  // Its folder cannot be made, in a file.
  await writeFile(join(dir, 'file'), '');
  const boxes = join(dir, 'file', 'boxes', 'gateway.sock');
  const authenticator = {
    authenticate: async () => undefined,
    admin: async () => undefined,
  };
  await assert.rejects(serve(gateway, {clients, boxes}, {authenticator}));
  assert.equal(existsSync(clients), false);
  const upstream = dial(clients);
  t.after(() => {
    upstream.close();
  });
  await assert.rejects(upstream.request('POST', '/', {}, {}));
});
