/**
 * node:sqlite, as Kysely's SQLite dialect asks for a database.
 * @module @sleepymug/fleet-gateway/db/sqlite
 */

import type {DatabaseSync, SQLInputValue, StatementSync} from 'node:sqlite';
import type {SqliteDatabase, SqliteStatement} from 'kysely';

/** `connection`, as Kysely takes one. */
export function kyselyDatabase(connection: DatabaseSync): SqliteDatabase {
  return {
    get inTransaction() {
      return connection.isTransaction;
    },
    prepare: sql => kyselyStatement(connection.prepare(sql)),
    close: () => {
      connection.close();
    },
  };
}

function kyselyStatement(statement: StatementSync): SqliteStatement {
  // Kysely leaves what a parameter is to the database, which refuses what it
  // does not take.
  const bound = (parameters: readonly unknown[]): SQLInputValue[] =>
    parameters as SQLInputValue[];
  return {
    reader: statement.columns().length > 0,
    all: parameters => statement.all(...bound(parameters)),
    run: parameters => statement.run(...bound(parameters)),
    iterate: parameters => statement.iterate(...bound(parameters)),
  };
}
