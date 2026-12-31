import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {test} from 'node:test';
import {dial, listen} from '@sleepymug/fleet-protocol/net';
import {serving} from '../test.util.ts';
import {serve} from './server.ts';

test('a gateway that cannot serve its boxes leaves no other socket served', async t => {
  const {dir, gateway} = await serving(t);
  const clients = join(dir, 'other.sock');
  // Its folder cannot be made, in a file.
  await writeFile(join(dir, 'file'), '');
  const boxes = join(dir, 'file', 'boxes', 'gateway.sock');
  await assert.rejects(serve(gateway, {clients, boxes}));
  assert.equal(existsSync(clients), false);
  const upstream = dial(clients);
  t.after(() => {
    upstream.close();
  });
  await assert.rejects(upstream.request('POST', '/', {}, {}));
});

test('a gateway whose optional port another process has is served without it, and says so', async t => {
  const {dir, gateway} = await serving(t);
  const other = await listen('http://127.0.0.1:0', {request: () => {}});
  t.after(() => other.close());
  const logs: string[] = [];
  const log = (message: string): void => {
    logs.push(message);
  };
  const sockets = {clients: join(dir, 'c.sock'), boxes: join(dir, 'b.sock')};
  const tcp = {address: other.address};
  await assert.rejects(serve(gateway, sockets, {tcp}), {code: 'EADDRINUSE'});
  const served = await serve(gateway, sockets, {
    tcp: {...tcp, optional: true},
    log,
  });
  t.after(() => served.close());
  assert.equal(served.tcp, undefined);
  assert.ok(logs.some(said => said.includes(`has ${other.address}`)));
});
