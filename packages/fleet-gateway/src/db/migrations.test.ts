import assert from 'node:assert/strict';
import {mkdtemp, rm, stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {test, type TestContext} from 'node:test';
import {copyOf, migrate} from './migrations.ts';

/** Parents, and children that go with them. */
const FAMILY = `
  CREATE TABLE parents (id TEXT PRIMARY KEY) STRICT;
  CREATE TABLE children (
    id TEXT PRIMARY KEY,
    parent TEXT NOT NULL REFERENCES parents (id) ON DELETE CASCADE
  ) STRICT;
  INSERT INTO parents VALUES ('ann');
  INSERT INTO children VALUES ('bob', 'ann');`;

/** The parents' table made again, with a column more, keeping `kept`. */
function rebuilt(kept: string): string {
  return `
    CREATE TABLE new_parents (
      id TEXT PRIMARY KEY,
      age INTEGER NOT NULL
    ) STRICT;
    INSERT INTO new_parents SELECT id, 40 FROM parents WHERE ${kept};
    DROP TABLE parents;
    ALTER TABLE new_parents RENAME TO parents;`;
}

/** A database open, its file in a folder removed once the test ends. */
async function opened(
  t: TestContext,
): Promise<{file: string; connection: DatabaseSync}> {
  const dir = await mkdtemp(join(tmpdir(), 'fleet-migrations-'));
  const file = join(dir, 'fleet.db');
  const connection = new DatabaseSync(file);
  t.after(async () => {
    connection.close();
    await rm(dir, {recursive: true, force: true});
  });
  return {file, connection};
}

/** A database's version, and its tables, by name. */
function schemaOf(connection: DatabaseSync): {
  version: unknown;
  tables: unknown[];
} {
  const version = connection.prepare('PRAGMA user_version').get()?.user_version;
  const tables = connection
    .prepare(
      "SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name",
    )
    .all()
    .map(({name}) => name);
  return {version, tables};
}

test('a step that fails leaves the version and the schema as the one before it did', async t => {
  const {file, connection} = await opened(t);
  const failing = 'CREATE TABLE pets (id TEXT) STRICT; CREATE TABLE pets (id);';
  await assert.rejects(
    migrate(connection, file, [FAMILY, failing]),
    /already exists/u,
  );
  assert.deepEqual(schemaOf(connection), {
    version: 1,
    tables: ['children', 'parents'],
  });
});

test('a step that makes a table again keeps the rows that refer to it, which still go with it after', async t => {
  const {file, connection} = await opened(t);
  await migrate(connection, file, [FAMILY]);
  await migrate(connection, file, [FAMILY, rebuilt('true')]);
  const rows = connection
    .prepare(
      'SELECT children.id, age FROM children JOIN parents ON parent = parents.id',
    )
    .all();
  assert.deepEqual(
    rows.map(row => ({...row})),
    [{id: 'bob', age: 40}],
  );
  connection.exec('DELETE FROM parents');
  assert.deepEqual(connection.prepare('SELECT * FROM children').all(), []);
});

test('a step that leaves rows referring to none fails', async t => {
  const {file, connection} = await opened(t);
  await assert.rejects(
    migrate(connection, file, [FAMILY, rebuilt('false')]),
    /the migration to version 2 leaves 1 rows referring to none, the first children's to parents/u,
  );
  assert.equal(schemaOf(connection).version, 1);
});

test('a database newer than the program is refused', async t => {
  const {file, connection} = await opened(t);
  await migrate(connection, file, [FAMILY, rebuilt('true')]);
  await assert.rejects(
    migrate(connection, file, [FAMILY]),
    /is a newer fleet-gateway's, its version 2, where this one knows 1/u,
  );
});

test('a database is copied beside itself, its owner’s alone, before it is migrated', async t => {
  const {file, connection} = await opened(t);
  await migrate(connection, file, [FAMILY]);
  await migrate(connection, file, [FAMILY, 'DROP TABLE children']);
  const copied = copyOf(file, 1);
  assert.equal((await stat(copied)).mode & 0o777, 0o600);
  const copy = new DatabaseSync(copied);
  t.after(() => {
    copy.close();
  });
  assert.deepEqual(schemaOf(copy), {
    version: 1,
    tables: ['children', 'parents'],
  });
  assert.equal(copy.prepare('SELECT * FROM children').all().length, 1);
});
