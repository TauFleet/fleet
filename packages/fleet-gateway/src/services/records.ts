/**
 * The specs staged, a row of the database each, by their digests.
 * @module @sleepymug/fleet-gateway/services/records
 */

import type {CapClassSpec} from '../caps/classes.ts';
import type {Handle, SpecsTable} from '../db/schema.ts';

/** A spec, as the gateway keeps it. */
export interface Spec {
  /** Its digest, which names it. */
  readonly digest: string;
  readonly name: string;
  readonly description: string;
  /** The protobuf services it serves. */
  readonly services: readonly string[];
  /** The digest of its package, in the store once uploaded; empty for none. */
  readonly package: string;
  readonly env: Readonly<Record<string, string>>;
  /**
   * What each of its package's commands does, in a sentence, by the command's
   * name.
   */
  readonly commands: Readonly<Record<string, string>>;
  /**
   * How a box's programs use its client: its package, or, for one without, the
   * client the sentence names; empty for a client made from its schema.
   */
  readonly client: string;
  /**
   * The digest of the client made from its schema, in the store; empty for a
   * spec that says how programs use another.
   */
  readonly generated: string;
  /**
   * Whether it is public, reached from every box and told the user each call
   * is of; else private, its server's user's alone.
   */
  readonly public: boolean;
  /** Its classes of caps, each once, by name, as declared. */
  readonly caps: readonly CapClassSpec[];
}

/** What of a spec its row has in JSON. */
type Body = Pick<Spec, 'services' | 'env' | 'commands' | 'caps'>;

/** The records of the specs staged. */
export class SpecRecords {
  constructor(private readonly handle: Handle) {}

  /** The spec of `digest`; none for one never staged. */
  async get(digest: string): Promise<Spec | undefined> {
    const row = await this.handle
      .selectFrom('specs')
      .selectAll()
      .where('digest', '=', digest)
      .executeTakeFirst();
    return row === undefined ? undefined : specOf(row);
  }

  /** The specs that services declared themselves with, each its last. */
  async declared(): Promise<Spec[]> {
    const rows = await this.handle
      .selectFrom('specs')
      .selectAll()
      .where('digest', 'in', ({selectFrom}) =>
        selectFrom('cap_spaces')
          .select('spec')
          .where('spec', 'is not', null)
          .$narrowType<{spec: string}>(),
      )
      .execute();
    return rows.map(specOf);
  }

  /**
   * Delete the specs whose digests are not among `kept`.
   * @returns how many went.
   */
  async deleteBut(kept: ReadonlySet<string>): Promise<number> {
    const {numDeletedRows} = await this.handle
      .deleteFrom('specs')
      .where('digest', 'not in', [...kept])
      .executeTakeFirst();
    return Number(numDeletedRows);
  }

  /** Keep a spec, its client's tree in the store; one there stays as it is. */
  async add(spec: Spec): Promise<void> {
    await this.handle
      .insertInto('specs')
      .values(rowOf(spec))
      .onConflict(conflict => conflict.doNothing())
      .execute();
  }
}

function rowOf(spec: Spec): SpecsTable {
  const {services, env, commands, caps} = spec;
  const body: Body = {services, env, commands, caps};
  return {
    digest: spec.digest,
    name: spec.name,
    description: spec.description,
    package: spec.package || null,
    client: spec.client,
    generated: spec.generated || null,
    public: spec.public ? 1 : 0,
    body: JSON.stringify(body),
  };
}

function specOf(row: SpecsTable): Spec {
  const {services, env, commands, caps} = JSON.parse(row.body) as Body;
  return {
    digest: row.digest,
    name: row.name,
    description: row.description,
    services,
    package: row.package ?? '',
    env,
    commands,
    client: row.client,
    generated: row.generated ?? '',
    public: row.public === 1,
    caps,
  };
}
