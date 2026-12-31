import assert from 'node:assert/strict';
import {test} from 'node:test';
import {BoxState} from '@sleepymug/fleet-protocol/gateway';
import {TestGateway} from './testing.ts';
import {
  echoService,
  recordsOf,
  serving,
  until,
  withUsers,
} from './test.util.ts';

test("the gateway restarted, a running box's helper dials it again, and a service's server opens its tunnel again", async t => {
  const server = await serving(t);
  const {client} = server;
  await client.serve(await echoService());
  const box = await client.create();
  await box.start();
  await server.restart();
  await until(
    () =>
      client.serviceList().then(
        list => list.some(({name}) => name === 'echo'),
        () => false,
      ),
    10_000,
    'the service to register again',
  );
  await until(
    async () =>
      (await box.info().catch(() => undefined))?.state === BoxState.STARTED,
    10_000,
    'the box to be taken as started',
  );
  assert.notEqual((await box.api.which({command: 'sh'})).path, '');
});

test('a gateway started later has the images admitted and the specs staged', async t => {
  const server = await serving(t);
  const {client} = server;
  await client.images.admit({
    name: 'tools',
    image: 'tools',
    description: 'More tools.',
  });
  const echo = {
    ...(await echoService()),
    env: {ECHO: 'loud'},
  };
  await client.serve({...echo, name: 'echo-public', public: true});
  await client.serve(echo);
  const listed = await client.serviceList();
  const digests = listed
    .filter(({name}) => name.startsWith('echo'))
    .map(({spec}) => spec);
  const specsOf = () => {
    const {specs} = recordsOf(server.gateway);
    return Promise.all(digests.map(digest => specs.get(digest)));
  };
  // Its own image is admitted as it opens, which nothing here waited for.
  await server.gateway.images.defaultImage();
  const images = await server.gateway.images.list();
  const specs = await specsOf();
  assert.deepEqual(
    specs.map(spec => [spec?.name, spec?.public, spec?.env]),
    [
      ['echo', false, {ECHO: 'loud'}],
      ['echo-public', true, {ECHO: 'loud'}],
    ],
  );
  await server.restart();
  assert.deepEqual(await server.gateway.images.list(), images);
  assert.deepEqual(await specsOf(), specs);
});

test('a gateway closed as it opened finishes admitting its image first', async () => {
  const logs: string[] = [];
  const gateway = await TestGateway.open({
    log: message => {
      logs.push(message);
    },
  });
  await gateway.close();
  assert.match(logs.join('\n'), /^admitted local as the image default, /mu);
});

test('users reach the gateway over TCP by their tokens, and on its socket: each makes and drives boxes of its own', async t => {
  const {gateway, alice} = await withUsers(t);
  const admins = await gateway.fleet.create();
  const alices = await alice.create();
  assert.equal((await alices.info()).owner, 'alice');
  assert.equal((await admins.info()).owner, 'admin');
  assert.deepEqual(
    (await alice.list()).map(box => box.id),
    [alices.id],
  );
  await alices.start();
  assert.equal(await alices.output(['sh', '-c', 'echo hi']), 'hi\n');
});
