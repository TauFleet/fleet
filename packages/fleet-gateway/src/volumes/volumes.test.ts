import assert from 'node:assert/strict';
import {readFile, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {test} from 'node:test';
import {Code, ConnectError} from '@connectrpc/connect';
import {type Fleet, type FleetBox, Reason, reasonOf} from '@sleepymug/fleet';
import {BoxState} from '@sleepymug/fleet-protocol/gateway';
import {recordsOf, type Serve, serving, withUsers} from '../test.util.ts';

/** Whether an error is the gateway's, for `reason`. */
function refused(reason: Reason): (error: unknown) => boolean {
  return error => reasonOf(error) === reason;
}

/** A new volume of `client`'s, by its id. */
async function volumeOf(client: Fleet): Promise<string> {
  const {id} = await client.volumes.create({});
  return id;
}

/** Where `path` in a box is on this machine. */
function at({driver}: Serve, box: FleetBox, path: string): string {
  return join(driver.root(box.id), path);
}

/** The caps of volumes that `client`, or a box it manages, holds. */
async function volumeCapsOf(client: Fleet, box?: string): Promise<string[]> {
  const holder =
    box === undefined ? undefined : {of: {case: 'box' as const, value: box}};
  const {caps} = await client.caps.list({holder});
  return caps
    .map(({cap}) => cap)
    .filter(cap => cap.startsWith('fleet:volume/'));
}

test('a volume is shared by the boxes that mount it, and kept when they are removed, and over a restart', async t => {
  const server = await serving(t);
  const {client} = server;
  const volume = await volumeOf(client);
  const writer = await client.create({mounts: [{volume, path: '/data/'}]});
  const reader = await client.create({
    mounts: [{volume, path: '/in/put', readOnly: true}],
  });
  await writeFile(at(server, writer, 'data/a.txt'), 'kept');
  assert.equal(
    await readFile(at(server, reader, 'in/put/a.txt'), 'utf8'),
    'kept',
  );
  const [mount] = (await reader.info()).mounts;
  assert.deepEqual(
    {...mount, $typeName: undefined},
    {volume, path: '/in/put', readOnly: true, $typeName: undefined},
  );
  assert.equal((await writer.info()).mounts[0]?.path, '/data');

  await server.restart();
  const kept = await client.volumes.get({volume});
  assert.deepEqual(kept.boxes, [writer.id, reader.id]);
  await writer.remove();
  await reader.remove();
  assert.deepEqual((await client.volumes.get({volume})).boxes, []);
  const next = await client.create({mounts: [{volume, path: '/data'}]});
  assert.equal(await readFile(at(server, next, 'data/a.txt'), 'utf8'), 'kept');
});

test("a box's README says which volumes it mounts, and where", async t => {
  const server = await serving(t);
  const volume = await volumeOf(server.client);
  const box = await server.client.create({
    mounts: [
      {volume, path: '/data'},
      {volume, path: '/seen', readOnly: true},
    ],
  });
  await box.start();
  const readme = await readFile(at(server, box, 'fleet/README.md'), 'utf8');
  assert.ok(
    readme.includes(`- \`/data\`, to read and write: the volume \`${volume}\``),
  );
  assert.ok(
    readme.includes(`- \`/seen\`, to read alone: the volume \`${volume}\``),
  );
});

test('a volume is not removed while a box there is mounts it: one never started, one that runs, one stopped, or one whose container is gone; it is once the box is removed', async t => {
  const server = await serving(t);
  const {client, driver} = server;
  const volume = await volumeOf(client);
  const box = await client.create({mounts: [{volume, path: '/data'}]});
  const staysIn = async (state: BoxState): Promise<void> => {
    assert.equal((await box.info()).state, state);
    await assert.rejects(
      client.volumes.remove({volume}),
      refused(Reason.VOLUME_IN_USE),
    );
    assert.ok(await driver.volumes.exists(volume));
  };
  await staysIn(BoxState.STOPPED);
  await box.start();
  await staysIn(BoxState.STARTED);
  await box.stop();
  await staysIn(BoxState.STOPPED);
  await driver.lose(box.id);
  await assert.rejects(box.start(), refused(Reason.BOX_GONE));
  await staysIn(BoxState.GONE);

  await box.remove();
  await client.volumes.remove({volume});
  assert.ok(!(await driver.volumes.exists(volume)));
  assert.deepEqual((await client.volumes.list({})).volumes, []);
  assert.deepEqual(await volumeCapsOf(client), []);
});

test('a volume is not removed while a box that mounts it is made', async t => {
  const server = await serving(t);
  const {client, driver} = server;
  const volume = await volumeOf(client);
  const reached = Promise.withResolvers<void>();
  const goOn = Promise.withResolvers<void>();
  const create = driver.create.bind(driver);
  driver.create = async spec => {
    reached.resolve();
    await goOn.promise;
    await create(spec);
  };
  const making = client.create({mounts: [{volume, path: '/data'}]});
  await reached.promise;
  await assert.rejects(
    client.volumes.remove({volume}),
    refused(Reason.VOLUME_IN_USE),
  );
  goOn.resolve();
  const box = await making;
  assert.deepEqual((await client.volumes.get({volume})).boxes, [box.id]);
});

test('no box mounts a volume that is being removed', async t => {
  const server = await serving(t);
  const {client, driver} = server;
  const volume = await volumeOf(client);
  const reached = Promise.withResolvers<void>();
  const goOn = Promise.withResolvers<void>();
  const remove = driver.volumes.remove.bind(driver.volumes);
  driver.volumes.remove = async id => {
    reached.resolve();
    await goOn.promise;
    await remove(id);
  };
  const removing = client.volumes.remove({volume});
  await reached.promise;
  await assert.rejects(
    client.create({mounts: [{volume, path: '/data'}]}),
    refused(Reason.NO_VOLUME),
  );
  goOn.resolve();
  await removing;
  assert.deepEqual(await client.list(), []);
});

test('a volume whose removal the backend fails is there still, to mount, or to remove again', async t => {
  const server = await serving(t);
  const {client, driver} = server;
  const volume = await volumeOf(client);
  const remove = driver.volumes.remove.bind(driver.volumes);
  driver.volumes.remove = async () => {
    throw new Error('fleet: volume is in use');
  };
  await assert.rejects(client.volumes.remove({volume}), /volume is in use/u);
  const box = await client.create({mounts: [{volume, path: '/data'}]});
  await box.remove();
  driver.volumes.remove = remove;
  await client.volumes.remove({volume});
});

test('a volume that is gone from the backend is not made again, empty, for a box', async t => {
  const server = await serving(t);
  const {client, driver} = server;
  const volume = await volumeOf(client);
  await driver.volumes.remove(volume);
  await assert.rejects(
    client.create({mounts: [{volume, path: '/data'}]}),
    /is gone from the box backend/u,
  );
  assert.deepEqual(await recordsOf(server.gateway).boxes.list(), []);
  assert.ok(!(await driver.volumes.exists(volume)));
  await client.volumes.remove({volume});
});

test("a volume's cap goes to its maker's line, and to no box that mounts it, or is made after; a box is made with it by who holds it, for who holds it", async t => {
  const server = await serving(t);
  const {client, gateway} = server;
  const maker = await client.create({});
  const {owner} = await maker.info();
  const asMaker = {user: owner, box: maker.id};
  const {id: volume} = await gateway.volumes.create('', asMaker);
  const cap = `fleet:volume/${volume}`;
  assert.deepEqual(await volumeCapsOf(client, maker.id), [cap]);
  assert.deepEqual(await volumeCapsOf(client), [cap]);

  const mounts = [{volume, path: '/data'}];
  const made = await client.create({maker: maker.id, mounts});
  assert.deepEqual(await volumeCapsOf(client, made.id), []);

  // One made for a box that does not hold it has it once that box does.
  const other = await client.create({});
  const forOther = {maker: other.id, mounts};
  await assert.rejects(client.create(forOther), refused(Reason.NO_VOLUME));
  const holder = {of: {case: 'box' as const, value: other.id}};
  await client.caps.grant({holder, cap});
  await client.create(forOther);

  // The maker gone, its user holds the volume still.
  await maker.remove();
  assert.deepEqual(await volumeCapsOf(client), [cap]);
});

test("a user's volumes are its own, but that the admin lists and removes them, as it must before it removes the user", async t => {
  const {alice, bob, carol} = await withUsers(t);
  const {id: volume, owner} = await alice.volumes.create({});
  assert.equal(owner, 'alice');
  await assert.rejects(
    carol.create({mounts: [{volume, path: '/data'}]}),
    refused(Reason.NO_VOLUME),
  );
  assert.deepEqual((await carol.volumes.list({})).volumes, []);
  assert.deepEqual((await bob.volumes.list({})).volumes, []);
  const {volumes} = await bob.volumes.list({all: true});
  assert.deepEqual(
    volumes.map(({id}) => id),
    [volume],
  );
  await assert.rejects(
    bob.users.remove({user: 'alice'}),
    (error: unknown) =>
      ConnectError.from(error).code === Code.FailedPrecondition,
  );
  await bob.volumes.remove({volume});
  await bob.users.remove({user: 'alice'});
});

test("a volume is asked for by the name its user gave it, which no other of the user's has, until it is removed", async t => {
  const {alice, bob} = await withUsers(t);
  const {id, name} = await alice.volumes.create({name: 'data'});
  assert.equal(name, 'data');
  await assert.rejects(
    alice.volumes.create({name: 'data'}),
    refused(Reason.NAME_TAKEN),
  );
  // Another user's is another, and the admin's own to the admin.
  const bobs = await bob.volumes.create({name: 'data'});
  await bob.volumes.remove({volume: 'data'});
  await assert.rejects(
    bob.volumes.get({volume: bobs.id}),
    refused(Reason.NO_VOLUME),
  );

  const box = await alice.create({mounts: [{volume: 'data', path: '/data'}]});
  assert.equal((await box.info()).mounts[0]?.volume, id);
  const got = await alice.volumes.get({volume: 'data'});
  assert.deepEqual([got.id, got.boxes], [id, [box.id]]);
  await box.remove();
  await alice.volumes.remove({volume: 'data'});
  const next = await alice.volumes.create({name: 'data'});
  assert.notEqual(next.id, id);
});

test("a volume's name is told from an id, and from a path in a mount as typed", async t => {
  const {client} = await serving(t);
  for (const name of ['vol-0123456789abcdef', 'a:b', '-a', 'a b']) {
    await assert.rejects(
      client.volumes.create({name}),
      (error: unknown) =>
        ConnectError.from(error).code === Code.InvalidArgument,
    );
  }
});

test('a mount is at an absolute path of its own', async t => {
  const {client} = await serving(t);
  const volume = await volumeOf(client);
  for (const paths of [['data'], ['/'], ['/data', '/x/../data/']]) {
    await assert.rejects(
      client.create({mounts: paths.map(path => ({volume, path}))}),
      (error: unknown) =>
        ConnectError.from(error).code === Code.InvalidArgument,
    );
  }
});
