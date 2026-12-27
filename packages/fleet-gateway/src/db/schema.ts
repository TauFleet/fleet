/**
 * The tables of the gateway's database, as its queries see them, which
 * ./migrations.ts makes. A column is what a query or a constraint uses, or a
 * plain value of a record's; what a record nests, and no query looks into, is
 * JSON, which its record store writes and reads.
 * @module @sleepymug/fleet-gateway/db/schema
 */

import type {Kysely} from 'kysely';

/** The database's tables, by name. */
export interface Schema {
  images: ImagesTable;
  installation: InstallationTable;
  specs: SpecsTable;
  trees: TreesTable;
}

/**
 * What a record store asks the database through: the database itself, or a
 * transaction of it.
 */
export type Handle = Kysely<Schema>;

/** The images admitted (../images/records.ts). */
export interface ImagesTable {
  name: string;
  ref: string;
  image_id: string;
  node: string;
  node_version: string;
  description: string;
  /** An ISO date. */
  admitted_at: string;
  asked: string;
}

/** What the installation keeps, one row (../installation.ts). */
export interface InstallationTable {
  /** Always 1. */
  id: number;
  device_id: string;
}

/** The services' specs, as staged (../services/records.ts). */
export interface SpecsTable {
  digest: string;
  name: string;
  description: string;
  /** The digest of its package, which may not have come in yet. */
  package: string | null;
  client: string;
  /** The tree of the client made from its schema. */
  generated: string | null;
  /** 0 or 1. */
  public: number;
  /** Its protobuf services, environment, commands and classes, in JSON. */
  body: string;
}

/** The trees in the store (../trees.ts). */
export interface TreesTable {
  digest: string;
  /** An ISO date. */
  added_at: string;
}
