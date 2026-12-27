import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {mkdtemp, rm, stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test, type TestContext} from 'node:test';
import {promisify} from 'node:util';
import {installationOf} from '../installation/installation.ts';
import {Database} from './database.ts';

const NOW = new Date('2026-01-02T03:04:05.678Z');

/** A file for a database, in a folder removed once the test ends. */
async function databaseFile(t: TestContext): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'fleet-db-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  return join(dir, 'fleet.db');
}

/** Open the database in another process, which says `open`, or why not. */
async function openElsewhere(file: string): Promise<string> {
  const program = `
    import {Database} from ${JSON.stringify(import.meta.resolve('./database.js'))};
    try {
      const db = await Database.open(process.argv[1]);
      await db.close();
      console.log('open');
    } catch (error) {
      console.log(error.message);
    }`;
  const {stdout} = await promisify(execFile)(process.execPath, [
    '--input-type=module',
    '--eval',
    program,
    file,
  ]);
  return stdout.trim();
}

test('a transaction that fails keeps nothing of what it wrote, and one that succeeds all of it', async t => {
  const db = await Database.open(await databaseFile(t));
  t.after(() => db.close());
  const failed = db.transaction(async records => {
    await records.trees.add('a', NOW);
    await records.trees.add('b', NOW);
    assert.equal(await records.trees.has('a'), true);
    throw new Error('given up');
  });
  await assert.rejects(failed, /given up/u);
  assert.equal(await db.records.trees.has('a'), false);
  assert.equal(await db.records.trees.has('b'), false);

  await db.transaction(async records => {
    await records.trees.add('a', NOW);
    await records.trees.add('b', NOW);
  });
  assert.equal(await db.records.trees.has('a'), true);
  assert.equal(await db.records.trees.has('b'), true);
});

test(
  "the database's own records, another transaction, and its close fail at once inside a transaction, which goes on",
  {timeout: 10_000},
  async t => {
    const db = await Database.open(await databaseFile(t));
    t.after(() => db.close());
    // Taken before the transaction, too.
    const {trees} = db.records;
    const inside = /inside a transaction/u;
    await db.transaction(async records => {
      await assert.rejects(db.records.trees.has('a'), inside);
      await assert.rejects(trees.add('a', NOW), inside);
      await assert.rejects(
        db.transaction(async () => {}),
        inside,
      );
      await assert.rejects(db.close(), inside);
      await records.trees.add('b', NOW);
    });
    assert.equal(await trees.has('a'), false);
    assert.equal(await trees.has('b'), true);
  },
);

test('what a transaction started and left has the records once it ended', async t => {
  const db = await Database.open(await databaseFile(t));
  t.after(() => db.close());
  const ended = Promise.withResolvers<void>();
  let left: Promise<boolean> | undefined;
  await db.transaction(async records => {
    await records.trees.add('a', NOW);
    left = ended.promise.then(() => db.records.trees.has('a'));
  });
  ended.resolve();
  assert.equal(await left, true);
});

test('a database is one process’s until it is closed, and its owner’s alone', async t => {
  const file = await databaseFile(t);
  const made = await Database.open(file);
  await made.close();
  // Opened again, it writes nothing, and holds it all the same.
  const db = await Database.open(file);
  assert.equal((await stat(file)).mode & 0o777, 0o600);
  assert.equal(
    await openElsewhere(file),
    `fleet: a gateway runs on this home already, with its database ${file} open: stop it first`,
  );
  await db.close();
  assert.equal(await openElsewhere(file), 'open');
});

test('the installation is made once, and is the same each time its database is opened', async t => {
  const file = await databaseFile(t);
  const first = await Database.open(file);
  const {deviceId} = await installationOf(first);
  assert.match(deviceId, /^[0-9a-f-]{36}$/u);
  assert.deepEqual(await installationOf(first), {deviceId});
  await first.close();
  const again = await Database.open(file);
  t.after(() => again.close());
  assert.deepEqual(await installationOf(again), {deviceId});
});
