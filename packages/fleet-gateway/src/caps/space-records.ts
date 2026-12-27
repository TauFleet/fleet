/**
 * The records of the services that declared caps (./spaces.ts), and of their
 * classes. Deleting a service deletes its classes, their caps, and every grant
 * of them.
 * @module @sleepymug/fleet-gateway/caps/space-records
 */

import type {Expression, ExpressionBuilder, Selectable, SqlBool} from 'kysely';
import type {
  CapClassesTable,
  CapSpacesTable,
  Handle,
  Schema,
} from '../db/schema.ts';
import type {CapClassSpec} from './classes.ts';
import type {Declaration, Space, SpaceId, SpaceName} from './spaces.ts';

/** The records of the services declared, and of their classes. */
export class SpaceRecords {
  constructor(private readonly handle: Handle) {}

  /** One service; none if it never declared its caps. */
  async get({service, user, id}: SpaceId): Promise<Space | undefined> {
    const row = await this.handle
      .selectFrom('cap_spaces')
      .selectAll()
      .where('service', '=', service)
      .where('user', 'is', user ?? null)
      .where('id', 'is', id ?? null)
      .executeTakeFirst();
    return row === undefined ? undefined : spaceOf(row);
  }

  /** The services `user` reaches, as `isReachedBy` (./spaces.ts) says. */
  async reachedBy(user: string): Promise<Space[]> {
    const rows = await this.handle
      .selectFrom('cap_spaces')
      .selectAll()
      .where(reachedBy(user))
      .execute();
    return rows.map(spaceOf);
  }

  /** Whether any service by `name` declared its caps, whatever its id. */
  async isKnown({service, user}: SpaceName): Promise<boolean> {
    const row = await this.handle
      .selectFrom('cap_spaces')
      .select('key')
      .where('service', '=', service)
      .where('user', 'is', user ?? null)
      .executeTakeFirst();
    return row !== undefined;
  }

  /**
   * Keep a service as it declares itself, without its classes, and as the last
   * declared by its name.
   * @returns its key, the same each time it declares itself.
   */
  async put(declaration: Omit<Declaration, 'classes'>): Promise<number> {
    const {service, user, id, serverUser, spec} = declaration;
    await this.handle
      .updateTable('cap_spaces')
      .set({is_last: 0})
      .where('service', '=', service)
      .where('user', 'is', user ?? null)
      .execute();
    const said = {
      server_user: serverUser ?? null,
      spec: spec ?? null,
      is_last: 1,
    };
    const known = await this.get(declaration);
    if (known !== undefined) {
      await this.handle
        .updateTable('cap_spaces')
        .set(said)
        .where('key', '=', known.key)
        .execute();
      return known.key;
    }
    const {key} = await this.handle
      .insertInto('cap_spaces')
      .values({service, user: user ?? null, id: id ?? null, ...said})
      .returning('key')
      .executeTakeFirstOrThrow();
    return key;
  }

  /** Delete the services by `name`, of every id. */
  async deleteNamed({service, user}: SpaceName): Promise<void> {
    await this.handle
      .deleteFrom('cap_spaces')
      .where('service', '=', service)
      .where('user', 'is', user ?? null)
      .execute();
  }

  /** Delete the private services of `user`. */
  async deleteOf(user: string): Promise<void> {
    await this.handle
      .deleteFrom('cap_spaces')
      .where('user', '=', user)
      .execute();
  }

  /** The classes the service of `space` declares. */
  async classesOf(space: number): Promise<CapClassSpec[]> {
    const rows = await this.handle
      .selectFrom('cap_classes')
      .selectAll()
      .where('space', '=', space)
      .execute();
    return rows.map(classOf);
  }

  /** Keep a class of `space`'s, in place of the one by its name. */
  async putClass(space: number, capClass: CapClassSpec): Promise<void> {
    const {name, description, defaults} = capClass;
    const said = {
      description,
      singular: defaults === undefined ? 0 : 1,
      for_admin: defaults?.admin === true ? 1 : 0,
      for_user: defaults?.user === true ? 1 : 0,
      for_box: defaults?.box === true ? 1 : 0,
    };
    await this.handle
      .insertInto('cap_classes')
      .values({space, name, ...said})
      .onConflict(conflict =>
        conflict.columns(['space', 'name']).doUpdateSet(said),
      )
      .execute();
  }

  /** Delete the class `name` of `space`'s, with its caps. */
  async deleteClass(space: number, name: string): Promise<void> {
    await this.handle
      .deleteFrom('cap_classes')
      .where('space', '=', space)
      .where('name', '=', name)
      .execute();
  }
}

/** `isReachedBy` (./spaces.ts) as a query's condition on `cap_spaces`. */
export function reachedBy(
  user: string,
): (builder: ExpressionBuilder<Schema, 'cap_spaces'>) => Expression<SqlBool> {
  return ({eb, or}) =>
    or([eb('cap_spaces.user', 'is', null), eb('cap_spaces.user', '=', user)]);
}

function spaceOf(row: Selectable<CapSpacesTable>): Space {
  return {
    key: row.key,
    service: row.service,
    user: row.user ?? undefined,
    id: row.id ?? undefined,
    serverUser: row.server_user ?? undefined,
    spec: row.spec ?? undefined,
    isLast: row.is_last === 1,
  };
}

function classOf(row: Selectable<CapClassesTable>): CapClassSpec {
  const {name, description} = row;
  if (row.singular === 0) return {name, description};
  const defaults = {
    admin: row.for_admin === 1,
    user: row.for_user === 1,
    box: row.for_box === 1,
  };
  return {name, description, defaults};
}
