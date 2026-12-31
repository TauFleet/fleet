/**
 * The tables of the gateway's database and what each column holds.
 * ./migrations.ts makes them, and says what must hold of them.
 *
 * A column is a plain value of a record's, or what a query or a constraint
 * uses. What a record nests, and no query looks into, is kept as JSON, which
 * its record store writes and reads.
 * @module @sleepymug/fleet-gateway/db/schema
 */

import type {Generated, Kysely} from 'kysely';

/** The database's tables, by name. */
export interface Schema {
  boxes: BoxesTable;
  cap_classes: CapClassesTable;
  cap_spaces: CapSpacesTable;
  caps: CapsTable;
  grants: GrantsTable;
  images: ImagesTable;
  installation: InstallationTable;
  lineage: LineageTable;
  mounts: MountsTable;
  passwords: PasswordsTable;
  sessions: SessionsTable;
  specs: SpecsTable;
  tokens: TokensTable;
  trees: TreesTable;
  usage: UsageTable;
  users: UsersTable;
  volumes: VolumesTable;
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

/** What the installation keeps, one row (../installation/records.ts). */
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

/** The trees in the store (../store/records.ts). */
export interface TreesTable {
  digest: string;
  /** An ISO date. */
  added_at: string;
}

/** The users, those removed too (../users/records.ts). */
export interface UsersTable {
  id: string;
  /** 1 for the gateway's admin, one user at most, and 0 for every other. */
  admin: number;
  /** An ISO date. */
  created_at: string;
  /** An ISO date; none for a user there is. */
  removed_at: string | null;
}

/** The users' tokens (../users/records.ts). */
export interface TokensTable {
  user: string;
  /** Its name, among its user's. */
  name: string;
  /** Its hash, in hex; the token itself is its user's alone. */
  sha256: string;
  /** An ISO date. */
  created_at: string;
  /** The user or the box whose call made it; none for one no call did. */
  created_by: string | null;
}

/** The users' passwords (../sessions/records.ts). */
export interface PasswordsTable {
  user: string;
  /** What is kept of it (../sessions/passwords.ts). */
  hash: string;
  /** An ISO date. */
  set_at: string;
}

/** The sessions signed in (../sessions/records.ts). */
export interface SessionsTable {
  /** Its secret's hash, in hex; the secret itself is its browser's alone. */
  sha256: string;
  user: string;
  /** The hash of the token it was signed in with; none for a password. */
  token: string | null;
  /** An ISO date. */
  created_at: string;
  /** An ISO date. */
  expires_at: string;
}

/** Each attempt at a models' provider (../models/records.ts). */
export interface UsageTable {
  /** When it ended, an ISO date. */
  at: string;
  user: string;
  /** The box that called; none for a client. */
  box: string | null;
  /** The tau run it was for, if it named one. */
  run: string | null;
  provider: string;
  model: string;
  /** Which of its call's attempts it was, the first 1. */
  attempt: number;
  /** How it ended: pi-ai's stop reason. */
  ended: string;
  /** Its tokens, those it read from the cache and wrote there apart. */
  input: number;
  output: number;
  cache_read: number;
  cache_write: number;
  /** In US dollars. */
  cost: number;
}

/** The boxes (../boxes/records.ts). */
export interface BoxesTable {
  id: string;
  /** The user whose it is. */
  owner: string;
  image: string;
  image_id: string;
  image_ref: string;
  image_description: string;
  node: string;
  node_version: string;
  /** The tree of the helper copied into it. */
  helper: string;
  /** In JSON. */
  env: string;
  /** Its token's hash, in hex. */
  token_sha256: string;
  /** An ISO date. */
  created_at: string;
  /**
   * The digest of its services' tree, as its helper last installed it whole;
   * none before the first, or while one is installed.
   */
  installed_tree: string | null;
}

/** The boxes each box was made for, on up (../boxes/records.ts). */
export interface LineageTable {
  box: string;
  /** 1 for the box it was made for, 2 for the one that was made for, on up. */
  depth: number;
  /** A box's id, though the box may be gone. */
  parent: string;
}

/** The volumes (../volumes/records.ts). */
export interface VolumesTable {
  id: string;
  /** The user whose it is. */
  owner: string;
  /** An ISO date. */
  created_at: string;
  /** What its user calls it, no other volume of the user's; null for none. */
  name: string | null;
}

/** The volumes each box mounts (../boxes/records.ts). */
export interface MountsTable {
  box: string;
  /** Where in the box: an absolute path, normalized. */
  path: string;
  volume: string;
  /** 1 for one the box only reads, and 0 for another. */
  read_only: number;
}

/** The services whose caps are kept (../caps/space-records.ts). */
export interface CapSpacesTable {
  key: Generated<number>;
  service: string;
  /** The user whose private service it is; none for a public one. */
  user: string | null;
  /** The id its server gives it; none for one that gives none. */
  id: string | null;
  /** The user whose server served it last; none for the gateway's own. */
  server_user: string | null;
  /** The spec it was declared with last; none for the gateway's own. */
  spec: string | null;
  /** 1 for the one declared last of those by its name, and 0 for the others. */
  is_last: number;
}

/** The classes of caps each service declares (../caps/space-records.ts). */
export interface CapClassesTable {
  key: Generated<number>;
  space: number;
  name: string;
  description: string;
  /** 1 for a class of one cap, 0 for one of instances. */
  singular: number;
  /** 1 for one granted the admin by default, as made, and 0 for another. */
  for_admin: number;
  /** Likewise any other user. */
  for_user: number;
  /** Likewise a box whose maker holds it. */
  for_box: number;
}

/** The caps there are to hold (../caps/cap-records.ts). */
export interface CapsTable {
  key: Generated<number>;
  class: number;
  /** An instance's; none for a singular class's one cap. */
  param: string | null;
  /** The user whose an instance is; none for a singular class's cap. */
  user: string | null;
}

/** Who holds each cap (../caps/cap-records.ts). */
export interface GrantsTable {
  cap: number;
  /** The holder, or, for a box, its owner. */
  user: string;
  /** The holder, for a box. */
  box: string | null;
}
