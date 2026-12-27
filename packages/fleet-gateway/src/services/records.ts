/**
 * The specs staged, a row of the database each, by their digests.
 * @module @sleepymug/fleet-gateway/services/records
 */

import type {Handle, SpecsTable} from '../db/schema.ts';
import type {Spec} from './specs.ts';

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
