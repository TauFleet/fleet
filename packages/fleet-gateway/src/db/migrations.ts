/**
 * The database's schema, as the ordered steps that make it, and what brings a
 * database to it. The database keeps its version, SQLite's `user_version`: how
 * many steps it had. Each step runs in a transaction with its version, so one
 * that fails leaves the database as it was. There is no step back: a database
 * newer than the program is refused.
 * @module @sleepymug/fleet-gateway/db/migrations
 */

import {rm} from 'node:fs/promises';
import type {DatabaseSync} from 'node:sqlite';
import {createPrivate} from './file.ts';

/**
 * The steps, the first making the first version. A step that a database in use
 * has had is never changed; another is added after it. What each table and
 * column holds is said in ./schema.ts; here, only why a constraint is there, or
 * is not.
 *
 * SQLite treats every NULL in a unique index as different from the others, so
 * two rows with a NULL would both be let in. Where a column may be NULL, its
 * unique index has `ifnull(column, '')` in its place: the empty text is no
 * value any of these columns has.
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
    -- No reference: a spec is staged before its package is uploaded.
    package TEXT,
    client TEXT NOT NULL,
    generated TEXT REFERENCES trees (digest),
    public INTEGER NOT NULL CHECK (public IN (0, 1)),
    body TEXT NOT NULL CHECK (json_valid(body)),
    -- A client is made for a spec that says none, and for no other.
    CHECK ((generated IS NULL) = (client <> ''))
  ) STRICT;

  CREATE TABLE users (
    id TEXT PRIMARY KEY,
    admin INTEGER NOT NULL CHECK (admin IN (0, 1)),
    created_at TEXT NOT NULL,
    removed_at TEXT,
    CHECK (admin = 0 OR removed_at IS NULL)
  ) STRICT;
  CREATE UNIQUE INDEX users_one_admin ON users (admin) WHERE admin = 1;

  CREATE TABLE tokens (
    user TEXT NOT NULL REFERENCES users (id),
    name TEXT NOT NULL,
    sha256 TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL,
    created_by TEXT,
    PRIMARY KEY (user, name)
  ) STRICT;

  CREATE TABLE boxes (
    id TEXT PRIMARY KEY,
    owner TEXT NOT NULL REFERENCES users (id),
    image TEXT NOT NULL,
    image_id TEXT NOT NULL,
    image_ref TEXT NOT NULL,
    image_description TEXT NOT NULL,
    node TEXT NOT NULL,
    node_version TEXT NOT NULL,
    helper TEXT NOT NULL REFERENCES trees (digest),
    labels TEXT NOT NULL CHECK (json_valid(labels)),
    env TEXT NOT NULL CHECK (json_valid(env)),
    token_sha256 TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL,
    -- No reference: a box's tree is made as it is sent, never in the store.
    installed_tree TEXT
  ) STRICT;
  CREATE INDEX boxes_of_owner ON boxes (owner);

  CREATE TABLE lineage (
    box TEXT NOT NULL REFERENCES boxes (id) ON DELETE CASCADE,
    depth INTEGER NOT NULL CHECK (depth > 0),
    -- No reference: a box keeps its lineage when a box in it is gone.
    parent TEXT NOT NULL,
    PRIMARY KEY (box, depth)
  ) STRICT;
  CREATE INDEX lineage_of_parent ON lineage (parent);

  CREATE TABLE cap_spaces (
    key INTEGER PRIMARY KEY,
    service TEXT NOT NULL,
    user TEXT REFERENCES users (id),
    id TEXT,
    server_user TEXT REFERENCES users (id),
    spec TEXT REFERENCES specs (digest),
    is_last INTEGER NOT NULL CHECK (is_last IN (0, 1)),
    -- The gateway's own services have neither.
    CHECK ((server_user IS NULL) = (spec IS NULL))
  ) STRICT;
  CREATE UNIQUE INDEX cap_spaces_one_service
    ON cap_spaces (service, ifnull(user, ''), ifnull(id, ''));
  CREATE UNIQUE INDEX cap_spaces_one_last
    ON cap_spaces (service, ifnull(user, '')) WHERE is_last = 1;

  CREATE TABLE cap_classes (
    key INTEGER PRIMARY KEY,
    space INTEGER NOT NULL REFERENCES cap_spaces (key) ON DELETE CASCADE,
    name TEXT NOT NULL,
    description TEXT NOT NULL,
    singular INTEGER NOT NULL CHECK (singular IN (0, 1)),
    for_admin INTEGER NOT NULL CHECK (for_admin IN (0, 1)),
    for_user INTEGER NOT NULL CHECK (for_user IN (0, 1)),
    for_box INTEGER NOT NULL CHECK (for_box IN (0, 1)),
    UNIQUE (space, name),
    -- A class of instances has no defaults.
    CHECK (singular = 1 OR for_admin + for_user + for_box = 0)
  ) STRICT;

  CREATE TABLE caps (
    key INTEGER PRIMARY KEY,
    class INTEGER NOT NULL REFERENCES cap_classes (key) ON DELETE CASCADE,
    param TEXT,
    user TEXT REFERENCES users (id),
    -- An instance has both, and a singular class's cap neither.
    CHECK ((param IS NULL) = (user IS NULL))
  ) STRICT;
  CREATE UNIQUE INDEX caps_one_cap ON caps (class, ifnull(param, ''));
  -- What a cap is looked up by.
  CREATE INDEX caps_of_class ON caps (class, param);

  CREATE TABLE grants (
    cap INTEGER NOT NULL REFERENCES caps (key) ON DELETE CASCADE,
    user TEXT NOT NULL REFERENCES users (id),
    box TEXT REFERENCES boxes (id) ON DELETE CASCADE
  ) STRICT;
  CREATE UNIQUE INDEX grants_one_grant ON grants (cap, user, ifnull(box, ''));
  -- What a holder holds, and whether it holds a cap.
  CREATE INDEX grants_of_holder ON grants (user, box, cap);
  CREATE INDEX grants_of_box ON grants (box);
  `,
  `
  CREATE TABLE passwords (
    user TEXT PRIMARY KEY REFERENCES users (id),
    hash TEXT NOT NULL,
    set_at TEXT NOT NULL
  ) STRICT;

  CREATE TABLE sessions (
    sha256 TEXT PRIMARY KEY,
    user TEXT NOT NULL REFERENCES users (id),
    -- A token removed takes the sessions signed in with it along.
    token TEXT REFERENCES tokens (sha256) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL
  ) STRICT;
  CREATE INDEX sessions_of_user ON sessions (user);
  CREATE INDEX sessions_of_token ON sessions (token);

  CREATE TABLE usage (
    at TEXT NOT NULL,
    user TEXT NOT NULL REFERENCES users (id),
    -- No reference: what a box used is kept when the box is gone.
    box TEXT,
    run TEXT,
    provider TEXT NOT NULL,
    model TEXT NOT NULL,
    attempt INTEGER NOT NULL CHECK (attempt > 0),
    ended TEXT NOT NULL,
    input INTEGER NOT NULL,
    output INTEGER NOT NULL,
    cache_read INTEGER NOT NULL,
    cache_write INTEGER NOT NULL,
    cost REAL NOT NULL
  ) STRICT;
  CREATE INDEX usage_of_user ON usage (user, at);
  CREATE INDEX usage_by_time ON usage (at);
  `,
  `
  CREATE TABLE volumes (
    id TEXT PRIMARY KEY,
    owner TEXT NOT NULL REFERENCES users (id),
    labels TEXT NOT NULL CHECK (json_valid(labels)),
    created_at TEXT NOT NULL
  ) STRICT;
  CREATE INDEX volumes_of_owner ON volumes (owner);

  CREATE TABLE mounts (
    box TEXT NOT NULL REFERENCES boxes (id) ON DELETE CASCADE,
    path TEXT NOT NULL,
    -- No cascade: a volume stays while a box there is mounts it.
    volume TEXT NOT NULL REFERENCES volumes (id),
    read_only INTEGER NOT NULL CHECK (read_only IN (0, 1)),
    PRIMARY KEY (box, path)
  ) STRICT;
  CREATE INDEX mounts_of_volume ON mounts (volume);
  `,
  `
  ALTER TABLE boxes DROP COLUMN labels;
  ALTER TABLE volumes DROP COLUMN labels;
  `,
  `
  ALTER TABLE volumes ADD COLUMN name TEXT;
  -- Any number of a user's volumes have none, each NULL its own.
  CREATE UNIQUE INDEX volumes_one_name ON volumes (owner, name);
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
  for (const [i, sql] of migrations.slice(version).entries()) {
    step(connection, sql, version + i + 1);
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
