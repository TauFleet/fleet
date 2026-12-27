/**
 * The gateway's database (docs/fleet-gateway/index.md#the-database), SQLite,
 * one file in its home, which one process has open, on one connection:
 *
 * - `await db.records.images.get(name)` runs one statement, on its own;
 * - `await db.transaction(async records => { … })` runs several as one, on the
 *   records it gives, all of what they write kept, or none.
 *
 * A transaction has the connection until it ends, so `db.records` would wait in
 * one for what waits for it: it fails there at once.
 * @module @sleepymug/fleet-gateway/db/database
 */

import {AsyncLocalStorage} from 'node:async_hooks';
import {DatabaseSync} from 'node:sqlite';
import {
  Kysely,
  SqliteDialect,
  type KyselyPlugin,
  type PluginTransformQueryArgs,
  type PluginTransformResultArgs,
  type QueryResult,
  type RootOperationNode,
  type UnknownRow,
} from 'kysely';
import {createPrivate} from './file.ts';
import {migrate, MIGRATIONS} from './migrations.ts';
import {Records} from './records.ts';
import type {Schema} from './schema.ts';
import {kyselyDatabase} from './sqlite.ts';

/** SQLite's code for a database another process has locked. */
const SQLITE_BUSY = 5;

/** A transaction, as what runs in it knows it. */
interface Running {
  hasEnded: boolean;
}

/** The gateway's database, open until it is closed. */
export class Database {
  /** The records, each statement on its own; not for use in a transaction. */
  readonly records: Records;
  private readonly kysely: Kysely<Schema>;
  /** The transaction the code running now is in. */
  private readonly running = new AsyncLocalStorage<Running>();

  private constructor(private readonly connection: DatabaseSync) {
    const dialect = new SqliteDialect({database: kyselyDatabase(connection)});
    this.kysely = new Kysely<Schema>({dialect});
    const alone = new Before(() => {
      this.checkOutside('its own records');
    });
    this.records = new Records(this.kysely.withPlugin(alone));
  }

  /**
   * Open the database `file`, made if it is not there, with the schema this
   * program has; refused while another process has it open.
   */
  static async open(file: string): Promise<Database> {
    await createPrivate(file);
    const connection = new DatabaseSync(file);
    try {
      configure(connection);
      await migrate(connection, file, MIGRATIONS);
      return new Database(connection);
    } catch (error) {
      connection.close();
      if (isBusy(error)) throw inUse(file);
      throw error;
    }
  }

  /**
   * Run `work` in a transaction, on the records it is given: what it writes is
   * kept once it succeeds, and none of it if it fails. Every other use of the
   * database waits for it, so it awaits nothing but those records.
   */
  async transaction<T>(work: (records: Records) => Promise<T>): Promise<T> {
    this.checkOutside('another transaction');
    const running: Running = {hasEnded: false};
    try {
      return await this.kysely
        .transaction()
        .execute(handle =>
          this.running.run(running, () => work(new Records(handle))),
        );
    } finally {
      running.hasEnded = true;
    }
  }

  /** Close the database, once what was asked of it before is done. */
  async close(): Promise<void> {
    this.checkOutside('its close');
    await this.kysely.connection().execute(async () => {
      this.connection.close();
    });
  }

  /** Fail in a transaction, which `what` would wait for, and it for `what`. */
  private checkOutside(what: string): void {
    const running = this.running.getStore();
    if (running === undefined || running.hasEnded) return;
    throw new Error(
      `fleet: the database is asked for ${what} inside a transaction, which would wait for itself: use the records the transaction gives`,
    );
  }
}

/** Runs `check` before each query of the handle it is a plugin of. */
class Before implements KyselyPlugin {
  constructor(private readonly check: () => void) {}

  transformQuery({node}: PluginTransformQueryArgs): RootOperationNode {
    this.check();
    return node;
  }

  async transformResult({
    result,
  }: PluginTransformResultArgs): Promise<QueryResult<UnknownRow>> {
    return result;
  }
}

/**
 * Take the database for this process alone, until it is closed, and have it
 * keep what it says it kept, through a loss of power too.
 */
function configure(connection: DatabaseSync): void {
  // Before the first read, which takes the lock, so that it is never let go.
  connection.exec('PRAGMA locking_mode = EXCLUSIVE');
  connection.exec('PRAGMA journal_mode = WAL');
  connection.exec('PRAGMA synchronous = FULL');
  connection.exec('PRAGMA foreign_keys = ON');
}

/** Whether SQLite failed since another process has the database locked. */
function isBusy(error: unknown): boolean {
  const {errcode} = error as {errcode?: unknown};
  // The code's low byte; the rest says more of it.
  return typeof errcode === 'number' && errcode % 256 === SQLITE_BUSY;
}

/** A refusal: another process has the database `file` open. */
function inUse(file: string): Error {
  return new Error(
    `fleet: a gateway runs on this home already, with its database ${file} open: stop it first`,
  );
}
