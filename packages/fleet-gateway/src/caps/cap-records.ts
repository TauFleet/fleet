/**
 * The records of the caps there are to hold, and of who holds each. A cap is a
 * singular class's one, or an instance. A holder is a user, or one of its
 * boxes; a box's grants are deleted with the box.
 * @module @sleepymug/fleet-gateway/caps/cap-records
 */

import {CALL_CAP, type CapName} from '@sleepymug/fleet-protocol/wire';
import type {ExpressionBuilder} from 'kysely';
import type {Handle, Schema} from '../db/schema.ts';
import type {Principal} from '../users/principal.ts';
import type {CapDefaults} from './classes.ts';
import {reachedBy} from './space-records.ts';
import type {SpaceId} from './spaces.ts';

/** A cap there is. */
export interface CapRecord {
  /** What it is known by. */
  readonly key: number;
  /** The user whose an instance is; none for a singular class's. */
  readonly user?: string;
}

/** A cap a holder holds, with what its class says of it. */
export interface HeldRecord extends Pick<CapName, 'class' | 'param'> {
  /** The key of its service's space. */
  readonly space: number;
  readonly description: string;
}

/** A cap a holder holds, with the service it is of. */
export interface HeldOfName extends Pick<CapName, 'class' | 'param'> {
  readonly space: SpaceId;
}

/** A box's holding of a service's `call`. */
export interface CallHeld {
  /** The box, by its id. */
  readonly box: string;
  /** The key of the service's space. */
  readonly space: number;
}

/** The caps there are, and their grants. */
export class CapRecords {
  constructor(private readonly handle: Handle) {}

  // The caps.

  /** The one cap of a class of `space`'s, or its instance `param`. */
  async get(
    space: number,
    className: string,
    param?: string,
  ): Promise<CapRecord | undefined> {
    const row = await this.handle
      .selectFrom('caps')
      .innerJoin('cap_classes', 'cap_classes.key', 'caps.class')
      .select(['caps.key', 'caps.user'])
      .where('cap_classes.space', '=', space)
      .where('cap_classes.name', '=', className)
      .where('caps.param', 'is', param ?? null)
      .executeTakeFirst();
    return row === undefined
      ? undefined
      : {key: row.key, user: row.user ?? undefined};
  }

  /** Add the one cap of a singular class `className` of `space`'s. */
  async addSingular(space: number, className: string): Promise<number> {
    return await this.add(space, className, {param: null, user: null});
  }

  /** Add the instance `param` of a class of `space`'s, as `user`'s. */
  async addInstance(
    space: number,
    className: string,
    {param, user}: {param: string; user: string},
  ): Promise<number> {
    return await this.add(space, className, {param, user});
  }

  private async add(
    space: number,
    className: string,
    cap: {param: string | null; user: string | null},
  ): Promise<number> {
    const {key: classKey} = await this.handle
      .selectFrom('cap_classes')
      .select('key')
      .where('space', '=', space)
      .where('name', '=', className)
      .executeTakeFirstOrThrow();
    const {key} = await this.handle
      .insertInto('caps')
      .values({class: classKey, ...cap})
      .returning('key')
      .executeTakeFirstOrThrow();
    return key;
  }

  /** Delete a cap: none holds it after. */
  async delete(key: number): Promise<void> {
    await this.handle.deleteFrom('caps').where('key', '=', key).execute();
  }

  /** Delete the instances that are `user`'s. */
  async deleteInstancesOf(user: string): Promise<void> {
    await this.handle.deleteFrom('caps').where('user', '=', user).execute();
  }

  /**
   * The caps granted a user of `kind` by default, of the services `user`
   * reaches.
   */
  async defaultsFor(
    user: string,
    kind: keyof Pick<CapDefaults, 'admin' | 'user'>,
  ): Promise<number[]> {
    const rows = await this.handle
      .selectFrom('caps')
      .innerJoin('cap_classes', 'cap_classes.key', 'caps.class')
      .innerJoin('cap_spaces', 'cap_spaces.key', 'cap_classes.space')
      .select('caps.key')
      .where(reachedBy(user))
      .where(`cap_classes.for_${kind}`, '=', 1)
      .execute();
    return rows.map(({key}) => key);
  }

  // The grants.

  /** Whether `holder` was granted the cap `cap`. */
  async isGranted(holder: Principal, cap: number): Promise<boolean> {
    const row = await this.handle
      .selectFrom('grants')
      .select('cap')
      .where('cap', '=', cap)
      .where(grantsOf(holder))
      .executeTakeFirst();
    return row !== undefined;
  }

  /** Grant `holder` each of `caps`; one it holds it holds still. */
  async grant(holder: Principal, caps: readonly number[]): Promise<void> {
    if (caps.length === 0) return;
    const {user, box = null} = holder;
    await this.handle
      .insertInto('grants')
      .values(caps.map(cap => ({cap, user, box})))
      .onConflict(conflict => conflict.doNothing())
      .execute();
  }

  /** Revoke `cap` of `holder`'s, if it holds it. */
  async revoke(holder: Principal, cap: number): Promise<void> {
    await this.handle
      .deleteFrom('grants')
      .where('cap', '=', cap)
      .where(grantsOf(holder))
      .execute();
  }

  /** Revoke every cap `user` and its boxes hold. */
  async revokeAll(user: string): Promise<void> {
    await this.handle.deleteFrom('grants').where('user', '=', user).execute();
  }

  /**
   * Revoke, for `user` and its boxes, each cap that is by default the admin's
   * and not a user's.
   */
  async revokeAdminsAlone(user: string): Promise<void> {
    await this.handle
      .deleteFrom('grants')
      .where('user', '=', user)
      .where('cap', 'in', caps =>
        caps
          .selectFrom('caps')
          .innerJoin('cap_classes', 'cap_classes.key', 'caps.class')
          .select('caps.key')
          .where('cap_classes.for_admin', '=', 1)
          .where('cap_classes.for_user', '=', 0),
      )
      .execute();
  }

  // What is held.

  /** Every cap `holder` holds, whatever its service. */
  async heldBy(holder: Principal): Promise<HeldRecord[]> {
    const rows = await this.held()
      .select([
        'cap_classes.space',
        'cap_classes.name',
        'cap_classes.description',
        'caps.param',
      ])
      .where(grantsOf(holder))
      .execute();
    return rows.map(({space, name, description, param}) => ({
      space,
      class: name,
      param: param ?? undefined,
      description,
    }));
  }

  /** The caps `holder` holds of every service by the name `service`. */
  async heldOf(holder: Principal, service: string): Promise<HeldOfName[]> {
    const rows = await this.held()
      .innerJoin('cap_spaces', 'cap_spaces.key', 'cap_classes.space')
      .select([
        'cap_spaces.user',
        'cap_spaces.id',
        'cap_classes.name',
        'caps.param',
      ])
      .where('cap_spaces.service', '=', service)
      .where(grantsOf(holder))
      .execute();
    return rows.map(({user, id, name, param}) => ({
      space: {service, user: user ?? undefined, id: id ?? undefined},
      class: name,
      param: param ?? undefined,
    }));
  }

  /** Of the services by `cap`'s name, those of which `holder` holds it. */
  async spacesGranting(holder: Principal, cap: CapName): Promise<SpaceId[]> {
    const {service, class: className, param} = cap;
    const rows = await this.held()
      .innerJoin('cap_spaces', 'cap_spaces.key', 'cap_classes.space')
      .select(['cap_spaces.user', 'cap_spaces.id'])
      .where('cap_spaces.service', '=', service)
      .where('cap_classes.name', '=', className)
      .where('caps.param', 'is', param ?? null)
      .where(grantsOf(holder))
      .execute();
    return rows.map(({user, id}) => ({
      service,
      user: user ?? undefined,
      id: id ?? undefined,
    }));
  }

  /** The caps `holder` holds that a box is granted by default. */
  async boxDefaultsHeldBy(holder: Principal): Promise<number[]> {
    const rows = await this.held()
      .select('caps.key')
      .where('cap_classes.for_box', '=', 1)
      .where(grantsOf(holder))
      .execute();
    return rows.map(({key}) => key);
  }

  /** The keys of the services whose `call` `holder` holds. */
  async callsHeldBy(holder: Principal): Promise<number[]> {
    const rows = await this.held()
      .select('cap_classes.space')
      .where('cap_classes.name', '=', CALL_CAP)
      .where(grantsOf(holder))
      .execute();
    return rows.map(({space}) => space);
  }

  /** Which services' `call` each of `user`'s boxes holds. */
  async callsOfBoxes(user: string): Promise<CallHeld[]> {
    return await this.held()
      .select(['cap_classes.space', 'grants.box'])
      .where('cap_classes.name', '=', CALL_CAP)
      .where('grants.user', '=', user)
      .where('grants.box', 'is not', null)
      .$narrowType<{box: string}>()
      .execute();
  }

  /** The grants, each with its cap and the cap's class. */
  private held() {
    return this.handle
      .selectFrom('grants')
      .innerJoin('caps', 'caps.key', 'grants.cap')
      .innerJoin('cap_classes', 'cap_classes.key', 'caps.class');
  }
}

/** The condition that a grant is `holder`'s own. */
function grantsOf({user, box}: Principal) {
  return ({eb, and}: ExpressionBuilder<Schema, 'grants'>) =>
    and([eb('grants.user', '=', user), eb('grants.box', 'is', box ?? null)]);
}
