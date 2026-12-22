import assert from 'node:assert/strict';
import {access} from 'node:fs/promises';
import {join} from 'node:path';
import {test} from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';
import type {HandlerContext} from '@connectrpc/connect';
import {callerOf, holderOf} from '@sleepymug/fleet';
import {echoSchema, serving} from '../test.util.ts';

/**
 * A box's program's call of the echo service's `Say`, at the box's own
 * socket, as the box: what it answers.
 */
function sayFrom(text: string): string {
  return [
    "import { request } from 'node:http'",
    "const call = request({ socketPath: process.env.FLEET_ADDRESS, path: '/services/echo/echo.v1.Echo/Say', method: 'POST', headers: { 'content-type': 'application/json' } }, (res) => {",
    "  let body = ''; res.on('data', (c) => { body += c }); res.on('end', () => { console.log(JSON.parse(body).text) })",
    '})',
    `call.end(JSON.stringify({ text: ${JSON.stringify(text)} }))`,
  ].join('\n');
}

test("a service declares its caps, is told those its caller holds of it, and creates one for its caller, which the caller's line holds", async t => {
  const {dir, client} = await serving(t);
  const {schema, Echo} = await echoSchema(dir);
  await client.serve({
    name: 'echo',
    description: 'Says back the caps its caller holds.',
    schema,
    services: [Echo],
    caps: {token: {description: 'A token, by its name.', parameterized: true}},
    routes: router =>
      router.service(Echo, {
        say: async (req: {text: string}, ctx: HandlerContext) => {
          if (req.text !== '') {
            await client.caps.create({
              cap: `echo:token/${req.text}`,
              holder: holderOf(ctx),
            });
          }
          return {text: callerOf(ctx).caps.join(' ')};
        },
      } as never),
  });
  const parent = await client.create();
  await parent.start();
  const run = async (text: string): Promise<string> =>
    (
      await parent.output([
        process.execPath,
        '--input-type=module',
        '--eval',
        sayFrom(text),
      ])
    ).trim();
  assert.equal(await run('one'), 'call');
  assert.equal(await run(''), 'call token/one');
  const listed = await client.caps.list({
    holder: {of: {case: 'box', value: parent.id}},
  });
  assert.ok(listed.caps.some(({cap}) => cap === 'echo:token/one'));
  assert.ok(
    (await client.caps.list({})).caps.some(({cap}) => cap === 'echo:token/one'),
  );
});

test('a service served again by its name with another id is another, whose caps are its own', async t => {
  const {dir, client} = await serving(t);
  const {schema, Echo} = await echoSchema(dir);
  const serve = async (id: string): Promise<() => Promise<void>> => {
    const registration = await client.serve({
      name: 'echo',
      id,
      description: 'Says back.',
      schema,
      services: [Echo],
      routes: router =>
        router.service(Echo, {say: () => ({text: 'hi'})} as never),
    });
    return async () => {
      registration.close();
      while (
        (await client.services.list({})).services.some(
          ({name}) => name === 'echo',
        )
      ) {
        await delay(10);
      }
    };
  };
  const stop = await serve('one');
  const box = await client.create({revoke: ['echo:call']});
  await stop();
  const stopOther = await serve('two');
  assert.deepEqual((await box.info()).services, ['echo', 'tau']);
  await stopOther();
  await serve('one');
  assert.deepEqual((await box.info()).services, ['tau']);
});

test('a service forgotten, once its server is gone, leaves no cap of its, and served again is one not known before', async t => {
  const {dir, client} = await serving(t);
  const {schema, Echo} = await echoSchema(dir);
  const serve = () =>
    client.serve({
      name: 'echo',
      id: 'one',
      description: 'Says back.',
      schema,
      services: [Echo],
      caps: {token: {description: 'A token.', parameterized: true}},
      routes: router =>
        router.service(Echo, {say: () => ({text: 'hi'})} as never),
    });
  const its = async (): Promise<string[]> =>
    (await client.caps.list({})).caps
      .map(({cap}) => cap)
      .filter(cap => cap.startsWith('echo:'));
  const registration = await serve();
  const box = await client.create({revoke: ['echo:call']});
  await client.caps.create({cap: 'echo:token/one'});
  assert.deepEqual(await its(), ['echo:call', 'echo:token/one']);
  registration.close();
  while ((await client.serviceList()).some(({name}) => name === 'echo')) {
    await delay(10);
  }
  await client.services.forget({name: 'echo'});
  assert.deepEqual(await its(), []);
  await serve();
  assert.deepEqual(await its(), ['echo:call']);
  assert.deepEqual((await box.info()).services, ['echo', 'tau']);
});

test("a box granted a service's call after it was made has the service's client from its next start", async t => {
  const {dir, client, driver} = await serving(t);
  const {schema, Echo} = await echoSchema(dir);
  await client.serve({
    name: 'echo',
    description: 'Says back.',
    schema,
    services: [Echo],
    routes: router =>
      router.service(Echo, {say: () => ({text: 'hi'})} as never),
  });
  const box = await client.create({revoke: ['echo:call']});
  assert.deepEqual((await box.info()).services, ['tau']);
  await client.caps.grant({
    holder: {of: {case: 'box', value: box.id}},
    cap: 'echo:call',
  });
  assert.deepEqual((await box.info()).services, ['echo', 'tau']);
  await box.start();
  await access(
    join(driver.root(box.id), 'fleet', 'node_modules', '@fleet', 'echo'),
  );
});

test('a box made before a service first registers holds its call, and has its client as it next starts', async t => {
  const {dir, client, driver} = await serving(t);
  const {schema, Echo} = await echoSchema(dir);
  const box = await client.create();
  await client.serve({
    name: 'echo',
    description: 'Says back.',
    schema,
    services: [Echo],
    routes: router =>
      router.service(Echo, {say: () => ({text: 'hi'})} as never),
  });
  assert.deepEqual((await box.info()).services, ['echo', 'tau']);
  await box.start();
  await access(
    join(driver.root(box.id), 'fleet', 'node_modules', '@fleet', 'echo'),
  );
});

test('a client makes a box for a box it manages: the box its child, which manages it, holding of the defaults what it holds', async t => {
  const {client} = await serving(t);
  const parent = await client.create({revoke: ['tau:call']});
  const child = await client.create({maker: parent.id});
  const info = await child.info();
  assert.equal(info.parent, parent.id);
  assert.deepEqual(info.services, []);
  const held = await client.caps.list({
    holder: {of: {case: 'box', value: parent.id}},
  });
  assert.ok(held.caps.some(({cap}) => cap === `fleet:box/${child.id}`));
});
