import assert from 'node:assert/strict';
import {test} from 'node:test';
import type {AcceptedTunnel} from '@sleepymug/fleet-protocol/net';
import {type Offered, Registrations} from './registrations.ts';
import type {Spec} from './records.ts';

/** A tunnel, open until it is closed. */
function tunnel(): AcceptedTunnel {
  const closed = Promise.withResolvers<void>();
  const open = {closed: closed.promise, close: closed.resolve};
  return open as unknown as AcceptedTunnel;
}

/** Alice's private service `echo`, its server's token's hash `tokenHash`. */
function offered(tokenHash: string): Offered {
  const spec: Partial<Spec> = {name: 'echo', public: false};
  return {spec: spec as Spec, opener: {user: 'alice', tokenHash}};
}

test('of two servers that register one name at once, the first has it', async () => {
  const registrations = new Registrations();
  const declared = Promise.withResolvers<void>();
  const first = registrations.register(
    offered('first'),
    () => declared.promise,
    tunnel,
  );
  await assert.rejects(
    registrations.register(offered('second'), async () => {}, tunnel),
    /another server serves echo now/u,
  );
  declared.resolve();
  await first;
  assert.equal(
    registrations.resolve('echo', 'alice')?.opener.tokenHash,
    'first',
  );
});

test('a server whose token is removed as it registers is refused, and its name another’s to have', async () => {
  const registrations = new Registrations();
  const declared = Promise.withResolvers<void>();
  const first = registrations.register(
    offered('removed'),
    () => declared.promise,
    () => assert.fail('its tunnel is taken'),
  );
  registrations.closeOf('alice', 'removed');
  await registrations.register(offered('other'), async () => {}, tunnel);
  declared.resolve();
  await assert.rejects(first, /the token the tunnel says was removed/u);
  assert.equal(
    registrations.resolve('echo', 'alice')?.opener.tokenHash,
    'other',
  );
});
