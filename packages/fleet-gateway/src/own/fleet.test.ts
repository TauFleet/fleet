import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {test} from 'node:test';
import {ADMIN, TestGateway} from '../testing.ts';

/** A gateway for a test, closed after it. */
async function opened(t: {
  after: (fn: () => Promise<void>) => void;
}): Promise<TestGateway> {
  const gateway = await TestGateway.open();
  t.after(() => gateway.close());
  return gateway;
}

let programs = 0;

/**
 * Run an ES module in box `id`, started, from its `/fleet/programs`, where it
 * imports the box's clients, as its agent would; what it wrote to stdout.
 */
async function runIn(
  gateway: TestGateway,
  id: string,
  source: readonly string[],
): Promise<string> {
  const program = join(
    gateway.driver.root(id),
    'fleet',
    'programs',
    `program-${++programs}.mjs`,
  );
  await writeFile(program, source.join('\n'));
  return await gateway.fleet.box(id).output([process.execPath, program]);
}

/**
 * Make a box of box `id`'s, as a program of its does, through the fleet SDK,
 * as the box, with the services named; its id.
 */
async function makeChild(
  gateway: TestGateway,
  id: string,
  services: readonly string[],
): Promise<string> {
  return (
    await runIn(gateway, id, [
      "import { Fleet } from '@sleepymug/fleet'",
      'const fleet = await Fleet.connect()',
      `const child = await fleet.create({ labels: { made: 'by a box' }, services: ${JSON.stringify(services)} })`,
      'console.log(child.id)',
      'await fleet.close()',
    ])
  ).trim();
}

test("a box made with fleet drives the gateway through the fleet SDK and command, as the box: the boxes it makes are its owner's and its children, and it reaches them, and theirs, alone", async t => {
  const gateway = await opened(t);
  const other = await gateway.fleet.create({labels: {who: 'other'}});
  const parent = await gateway.box({services: ['fleet']});
  const child = await makeChild(gateway, parent.id, ['fleet']);
  await gateway.fleet.box(child).start();
  const grandchild = await makeChild(gateway, child, []);

  const listed = JSON.parse(
    await runIn(gateway, parent.id, [
      "import { Fleet } from '@sleepymug/fleet'",
      'const fleet = await Fleet.connect()',
      'const boxes = await fleet.list()',
      'const images = await fleet.imageList()',
      'console.log(JSON.stringify({',
      '  boxes: boxes.map(box => [box.id, box.owner, box.parent, box.labels.made]),',
      '  images: images.map(image => image.name),',
      '}))',
      'await fleet.close()',
    ]),
  ) as unknown;
  assert.deepEqual(listed, {
    boxes: [
      [child, ADMIN, parent.id, 'by a box'],
      [grandchild, ADMIN, child, 'by a box'],
    ],
    images: ['default'],
  });
  const command = await parent.box.output(['fleet', 'box', 'list']);
  assert.match(command, new RegExp(`^${child}\\s.*\\s${parent.id}\\s`, 'mu'));
  assert.match(command, new RegExp(`^${grandchild}\\s.*\\s${child}\\s`, 'mu'));

  // Its owner, as a client, reaches them all, each saying its parent.
  assert.deepEqual(
    (await gateway.fleet.list()).map(box => [box.id, box.parent]),
    [
      [other.id, ''],
      [parent.id, ''],
      [child, parent.id],
      [grandchild, child],
    ],
  );
});

test('removing a box removes the boxes it made, and theirs, on down', async t => {
  const gateway = await opened(t);
  const other = await gateway.fleet.create({labels: {who: 'other'}});
  const parent = await gateway.box({services: ['fleet']});
  const first = await makeChild(gateway, parent.id, []);
  const second = await makeChild(gateway, parent.id, ['fleet']);
  await gateway.fleet.box(second).start();
  const third = await makeChild(gateway, second, []);
  assert.deepEqual(
    (await gateway.fleet.list()).map(box => box.id),
    [other.id, parent.id, first, second, third],
  );

  await parent.box.remove();
  assert.deepEqual(
    (await gateway.fleet.list()).map(box => box.id),
    [other.id],
  );
});
