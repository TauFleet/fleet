import assert from 'node:assert/strict';
import {readdir, readFile, writeFile} from 'node:fs/promises';
import {connect, createServer, type Socket} from 'node:net';
import {dirname, join} from 'node:path';
import {test} from 'node:test';
import {BoxState} from '@sleepymug/fleet-protocol/gateway';
import {Fleet, Reason, reasonOf} from '@sleepymug/fleet';
import {echoService, recordsOf, serving, until} from '../test.util.ts';

test('a box runs from its start until it is stopped, and its watch follows it', async t => {
  const {client} = await serving(t);
  const box = await client.create({});
  const states: Array<BoxState | 'removed'> = [];
  const stop = box.watch(state => {
    states.push(state);
  });
  await box.start();
  assert.equal((await box.info()).state, BoxState.STARTED);
  await new Promise(resolve => setTimeout(resolve, 300));
  assert.equal(
    (await box.info()).state,
    BoxState.STARTED,
    'nothing stops it but a stop',
  );
  await box.stop();
  assert.equal((await box.info()).state, BoxState.STOPPED);
  await box.remove();
  await until(
    () => states.at(-1) === 'removed',
    5000,
    'the watch to see the removal',
  );
  stop();
  assert.deepEqual(states, [
    BoxState.STOPPED,
    BoxState.STARTING,
    BoxState.STARTED,
    BoxState.STOPPING,
    BoxState.STOPPED,
    'removed',
  ]);
});

test("a box's watch follows it on once its connection is lost, or the gateway restarted", async t => {
  const server = await serving(t);
  const {dir, client, paths, token} = server;
  const box = await client.create({});
  await box.start();
  // What the watch's client connects through, whose connections are cut.
  const connections = new Set<Socket>();
  const through = createServer(connection => {
    connections.add(connection);
    const gateway = connect(paths.socket);
    const cut = () => {
      connection.destroy();
      gateway.destroy();
    };
    for (const socket of [connection, gateway]) {
      socket.on('error', cut);
      socket.on('close', cut);
    }
    connection.pipe(gateway).pipe(connection);
  });
  const address = join(dir, 'through.sock');
  await new Promise<void>(resolve => through.listen(address, resolve));
  const watching = await Fleet.connect({address, token});
  t.after(async () => {
    await watching.close();
    through.close();
  });
  const states: Array<BoxState | 'removed'> = [];
  const stop = watching.box(box.id).watch(state => {
    states.push(state);
  });
  t.after(async () => {
    stop();
  });
  const told = (count: number, what: string) =>
    until(() => states.length >= count, 10_000, `the watch to say ${what}`);
  await told(1, 'the box is started');
  for (const connection of connections) {
    connection.destroy();
  }
  await told(2, 'so again on another connection');
  await server.restart();
  await told(3, 'so again of the gateway restarted');
  await box.stop();
  await until(
    () => states.at(-1) === BoxState.STOPPED,
    10_000,
    'the watch to see the stop',
  );
  assert.ok(!states.includes('removed'), states.join(', '));
});

test('a box is given its tree once, as its record keeps, and again once its record does not', async t => {
  const server = await serving(t);
  const {client, driver} = server;
  await client.serve(await echoService());
  const box = await client.create({revoke: ['tau:call']});
  await box.start();
  const treeKept = async (): Promise<string | undefined> => {
    const record = await recordsOf(server.gateway).boxes.get(box.id);
    return record?.installedTree;
  };
  const tree = await treeKept();
  assert.match(tree ?? '', /^[0-9a-f]{64}$/u);
  const readme = join(driver.root(box.id), 'fleet', 'README.md');
  assert.deepEqual((await readdir(dirname(readme))).sort(), [
    'README.md',
    'node_modules',
    'programs',
  ]);
  await writeFile(readme, 'changed');
  await box.stop();
  await box.start();
  await server.restart();
  await until(
    async () =>
      (await box.info().catch(() => undefined))?.state === BoxState.STARTED,
    10_000,
    'the box to be taken as started',
  );
  assert.equal(
    await readFile(readme, 'utf8'),
    'changed',
    'a box that holds its tree is not given it again',
  );
  await recordsOf(server.gateway).boxes.setInstalledTree(box.id, undefined);
  await server.restart();
  await until(
    async () => (await readFile(readme, 'utf8')) !== 'changed',
    10_000,
    'the box to be given its tree again',
  );
  await until(
    async () =>
      (await box.info().catch(() => undefined))?.state === BoxState.STARTED,
    10_000,
    'the box to be taken as started',
  );
  assert.match(await readFile(readme, 'utf8'), /## echo/u);
  assert.equal(await treeKept(), tree);
});

test('a box is recorded, with its caps, before its container is made: one it is refused a cap for, or whose container is not made, leaves nothing, and a record without a container is a box gone, which is removed', async t => {
  const server = await serving(t);
  const {client, driver} = server;
  const leavesNothing = async (): Promise<void> => {
    assert.deepEqual(await recordsOf(server.gateway).boxes.list(), []);
    const {caps} = await client.caps.list({});
    assert.deepEqual(
      caps.filter(({cap}) => cap.startsWith('fleet:box/')),
      [],
    );
  };
  // Refused once its record is written, and its defaults granted.
  await assert.rejects(client.create({grant: ['notes:call']}));
  await leavesNothing();

  const create = driver.create.bind(driver);
  driver.create = async () => {
    throw new Error('no container');
  };
  await assert.rejects(client.create({}));
  driver.create = create;
  assert.deepEqual(await client.list(), []);
  await leavesNothing();

  // As if the gateway died once the record was written, before the container
  // was made.
  const box = await client.create({});
  await driver.lose(box.id);
  await server.restart();
  await assert.rejects(
    box.start(),
    (error: unknown) => reasonOf(error) === Reason.BOX_GONE,
  );
  assert.equal((await box.info()).state, BoxState.GONE);
  await box.remove();
  assert.deepEqual(await client.list(), []);
});
