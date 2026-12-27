/**
 * The database's schema, as the ordered steps that make it, and what brings a
 * database to it. The database keeps how many steps it had, its version,
 * SQLite's `user_version`; each step runs in a transaction with its version,
 * so that one that fails leaves the database as it was. There is no step
 * back: a database newer than the program is refused.
 * @module @sleepymug/fleet-gateway/db/migrations
 */

import {rm} from 'node:fs/promises';
import type {DatabaseSync} from 'node:sqlite';
import {createPrivate} from './file.ts';

/**
 * The steps, the first making the first version. A step that was released is
 * never changed; another is added after it.
 */
export const MIGRATIONS: readonly string[] = [
  `
  CREATE TABLE installation (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    device_id TEXT NOT NULL
  ) STRICT;

  CREATE TABLE trees (
    digest TEXT PRIMARY KEY,
    added_at TEXT NOT NULL
  ) STRICT;

  CREATE TABLE images (
    name TEXT PRIMARY KEY,
    ref TEXT NOT NULL,
    image_id TEXT NOT NULL,
    node TEXT NOT NULL,
    node_version TEXT NOT NULL,
    description TEXT NOT NULL,
    admitted_at TEXT NOT NULL,
    asked TEXT NOT NULL
  ) STRICT;

  CREATE TABLE specs (
    digest TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL,
    package TEXT,
    client TEXT NOT NULL,
    generated TEXT REFERENCES trees (digest),
    public INTEGER NOT NULL CHECK (public IN (0, 1)),
    body TEXT NOT NULL CHECK (json_valid(body)),
    -- A client is made for a spec that says none, and for no other.
    CHECK ((generated IS NULL) = (client <> ''))
  ) STRICT;
  `,
];

/**
 * Bring the database `connection` has open, `file`, to the last of
 * `migrations`. One that had some of them already is first copied beside
 * itself, as {@link copyOf} names the copy. A connection it fails on is only to
 * be closed.
 */
export async function migrate(
  connection: DatabaseSync,
  file: string,
  migrations: readonly string[],
): Promise<void> {
  const version = versionOf(connection);
  if (version > migrations.length) {
    throw new Error(
      `fleet: the database ${file} is a newer fleet-gateway's, its version ${version}, where this one knows ${migrations.length}: run the newer one`,
    );
  }
  if (version === migrations.length) return;
  if (version > 0) await keepCopy(connection, copyOf(file, version));
  // A step that makes a table again drops the old one, which would take the
  // rows that refer to it along; and SQLite turns this off between
  // transactions alone.
  connection.exec('PRAGMA foreign_keys = OFF');
  for (let next = version + 1; next <= migrations.length; next++) {
    step(connection, migrations[next - 1] ?? '', next);
  }
  connection.exec('PRAGMA foreign_keys = ON');
}

/** Where the copy of a database, as it was at `version`, is kept. */
export function copyOf(file: string, version: number): string {
  return `${file}.v${version}`;
}

/** How many steps a database had; none for a new one. */
function versionOf(connection: DatabaseSync): number {
  const row = connection.prepare('PRAGMA user_version').get();
  return Number(row?.user_version);
}

/** Copy the database whole to `copy`, in place of an earlier copy there. */
async function keepCopy(connection: DatabaseSync, copy: string): Promise<void> {
  await rm(copy, {force: true});
  await createPrivate(copy);
  connection.prepare('VACUUM INTO ?').run(copy);
}

/** Run the step to `version`, and keep the version, both or neither. */
function step(connection: DatabaseSync, sql: string, version: number): void {
  connection.exec('BEGIN IMMEDIATE');
  try {
    connection.exec(sql);
    checkReferences(connection, version);
    connection.exec(`PRAGMA user_version = ${version}`);
    connection.exec('COMMIT');
  } catch (error) {
    // Some failures, as of a full disk, end the transaction themselves.
    if (connection.isTransaction) connection.exec('ROLLBACK');
    throw error;
  }
}

/** Refuse a step that leaves rows referring to rows that are not there. */
function checkReferences(connection: DatabaseSync, version: number): void {
  const dangling = connection.prepare('PRAGMA foreign_key_check').all();
  const [first] = dangling;
  if (first === undefined) return;
  throw new Error(
    `fleet: the migration to version ${version} leaves ${dangling.length} rows referring to none, the first ${String(first.table)}'s to ${String(first.parent)}`,
  );
}
