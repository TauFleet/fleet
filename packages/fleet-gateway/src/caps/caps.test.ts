import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {test} from 'node:test';
import {echoRoutes, echoSchema, makeChild, runIn} from '../test.util.ts';
import {ADMIN, TestGateway} from '../testing.ts';

/** A gateway for a test, closed after it, serving the echo service. */
async function opened(t: {
  after: (fn: () => Promise<void>) => void;
}): Promise<TestGateway> {
  const gateway = await TestGateway.open();
  t.after(() => gateway.close());
  const {schema, Echo} = await echoSchema(gateway.dir);
  for (const name of ['echo', 'other']) {
    await gateway.fleet.serve({
      name,
      description: 'Says back what it is told.',
      schema,
      services: [Echo],
      routes: echoRoutes(Echo),
    });
  }
  return gateway;
}

/** The capabilities box `id` holds, as its info says them, sorted. */
async function held(gateway: TestGateway, id: string): Promise<string[]> {
  return [...(await gateway.fleet.box(id).info()).grants].sort();
}

test('a box holds what its maker grants it, each one its maker holds; granted none, what its services bring, of what its maker holds; and each service it has, either way; its README says them', async t => {
  const gateway = await opened(t);
  const parent = await gateway.box({services: ['fleet', 'echo']});
  assert.deepEqual(await held(gateway, parent.id), [
    'boxes.create',
    'image:*',
    'models',
    'service:echo',
  ]);
  const child = await makeChild(gateway, parent.id, ['fleet', 'echo']);
  assert.deepEqual(await held(gateway, child), [
    'boxes.create',
    'image:*',
    'models',
    'service:echo',
  ]);

  const narrowed = await gateway.box({
    services: ['fleet'],
    grants: ['boxes.create', 'image:default'],
  });
  assert.deepEqual(await held(gateway, narrowed.id), [
    'boxes.create',
    'image:default',
  ]);
  assert.match(
    await readFile(
      join(gateway.driver.root(narrowed.id), 'fleet', 'README.md'),
      'utf8',
    ),
    /\n\nIts calls of the gateway may do what the capabilities it holds let them, alone: `boxes.create`, `image:default`\./u,
  );
  // Its box's services bring what it holds of theirs alone.
  const narrower = await makeChild(gateway, narrowed.id, ['fleet']);
  assert.deepEqual(await held(gateway, narrower), [
    'boxes.create',
    'image:default',
  ]);
});

test('a box granted another box drives it, and the boxes made under it, as it does those it made', async t => {
  const gateway = await opened(t);
  const target = await gateway.box({labels: {who: 'target'}});
  const driver = await gateway.box({
    services: ['fleet'],
    grants: ['boxes.create', 'image:*', `box:${target.id}`],
  });
  const made = await makeChild(gateway, driver.id, []);
  const said = JSON.parse(
    await runIn(gateway, driver.id, [
      "import { Fleet } from '@sleepymug/fleet'",
      'const fleet = await Fleet.connect()',
      'const boxes = await fleet.list()',
      `const out = await fleet.box(${JSON.stringify(target.id)}).output(['sh', '-c', 'echo hi'])`,
      'console.log(JSON.stringify({ boxes: boxes.map(box => box.id), out }))',
      'await fleet.close()',
    ]),
  ) as unknown;
  assert.deepEqual(said, {boxes: [target.id, made], out: 'hi\n'});
});

test("a box lists the services it holds, beside the gateway's own, and a service is told the lineage of the box that calls it", async t => {
  const gateway = await opened(t);
  const parent = await gateway.box({services: ['fleet', 'echo']});
  const listed = JSON.parse(
    await runIn(gateway, parent.id, [
      "import { Fleet } from '@sleepymug/fleet'",
      'const fleet = await Fleet.connect()',
      'console.log(JSON.stringify((await fleet.serviceList()).map(({ name }) => name)))',
      'await fleet.close()',
    ]),
  ) as unknown;
  assert.deepEqual(listed, ['echo', 'fleet', 'tau']);

  const child = await makeChild(gateway, parent.id, ['echo']);
  await gateway.fleet.box(child).start();
  const said = JSON.parse(
    await runIn(gateway, child, [
      "import { echo } from '@fleet/echo'",
      "console.log(JSON.stringify(await echo.say({ text: 'hi' })))",
    ]),
  ) as {from: string};
  assert.equal(said.from, `${child} of ${ADMIN} under ${parent.id}`);
});
