/**
 * What is granted as things are made, or change (docs/fleet-gateway/caps.md):
 * a user added, the admin moved, a class of caps declared for the first time,
 * a box or a volume made.
 *
 * Each default is written as a grant when the thing is made, never worked out
 * when a cap is checked, so that a cap that was revoked stays revoked. Each
 * function here is a step of the transaction that makes the change: it takes
 * that transaction's records.
 * @module @sleepymug/fleet-gateway/caps/granting
 */

import {Code, ConnectError} from '@connectrpc/connect';
import {capName, FLEET_SERVICE} from '@sleepymug/fleet-protocol/wire';
import type {BoxRecord} from '../boxes/records.ts';
import type {Records} from '../db/records.ts';
import {noCap} from '../failure.ts';
import type {Principal} from '../users/principal.ts';
import {type CapClassSpec, type CapDefaults, declares} from './classes.ts';
import {BOX_CLASS, VOLUME_CLASS} from './names.ts';
import type {NamedCap, Naming} from './naming.ts';
import {type Declaration, isReachedBy} from './spaces.ts';

/** The caps a box is asked to be made with, each by its name. */
export interface AskedCaps {
  /** Those granted it beside its defaults. */
  readonly grant: readonly string[];
  /** Those it is made without. */
  readonly revoke: readonly string[];
}

// The users.

/** Grant a user the defaults of its kind. */
export async function grantUser(
  records: Records,
  user: string,
  kind: 'admin' | 'user',
): Promise<void> {
  const caps = await records.caps.defaultsFor(user, kind);
  await records.caps.grant({user}, caps);
}

/**
 * Take the admin's caps from a user that is the admin no longer, and from its
 * boxes: each cap that is by default the admin's and not a user's. Then grant
 * it a user's defaults.
 */
export async function demoteAdmin(
  records: Records,
  user: string,
): Promise<void> {
  await records.caps.revokeAdminsAlone(user);
  await grantUser(records, user, 'user');
}

/**
 * Drop everything of the caps that is a removed user's: its private services,
 * its instances, and what it holds.
 */
export async function dropUser(records: Records, user: string): Promise<void> {
  await records.spaces.deleteOf(user);
  await records.caps.deleteInstancesOf(user);
  await records.caps.revokeAll(user);
}

// The services.

/**
 * Declare a service's classes of caps, as it registers. A class it did not
 * have is granted, by its defaults, to every holder there is, as if each were
 * made now. A class it has no more, or has as the other kind, is dropped, with
 * its instances and grants. The other services by its name, with other ids,
 * keep theirs.
 */
export async function declare(
  records: Records,
  declaration: Declaration,
): Promise<void> {
  const {classes} = declaration;
  const space = await records.spaces.put(declaration);
  const known = await records.spaces.classesOf(space);
  const dropped = known.filter(capClass => !declares(classes, capClass));
  const added = classes.filter(capClass => !declares(known, capClass));
  for (const {name} of dropped) {
    await records.spaces.deleteClass(space, name);
  }
  for (const capClass of classes) {
    await records.spaces.putClass(space, capClass);
  }
  for (const capClass of added) {
    await grantDeclared(records, declaration, space, capClass);
  }
}

/**
 * Grant the cap of a class just added to the service of `space` to the holders
 * its defaults name. A class of instances has no defaults: each instance is
 * granted as it is created.
 */
async function grantDeclared(
  records: Records,
  service: Declaration,
  space: number,
  {name, defaults}: CapClassSpec,
): Promise<void> {
  if (defaults === undefined) return;
  const cap = await records.caps.addSingular(space, name);
  const users = await usersGranted(records, service, defaults);
  for (const user of users) {
    await records.caps.grant({user}, [cap]);
  }
  if (!defaults.box) return;
  for (const box of await boxesGranted(records, users)) {
    await records.caps.grant(box, [cap]);
  }
}

/** The users that reach `service` and that `defaults` grant. */
async function usersGranted(
  records: Records,
  service: Declaration,
  defaults: CapDefaults,
): Promise<ReadonlySet<string>> {
  const users = await records.users.present();
  const granted = users.filter(
    ({id, admin}) =>
      isReachedBy(service, id) && (admin ? defaults.admin : defaults.user),
  );
  return new Set(granted.map(({id}) => id));
}

/**
 * The boxes granted a cap just declared, when `users` were granted it.
 *
 * A box is granted it if its maker holds it: the box it was made for, or its
 * user. That box was granted it if its own maker holds it, and so on up to the
 * user. So a box is granted it if its user is, unless a box on the way up is
 * gone: one that is gone holds nothing to pass on.
 */
async function boxesGranted(
  records: Records,
  users: ReadonlySet<string>,
): Promise<Principal[]> {
  const boxes = await records.boxes.list();
  const there = new Set(boxes.map(({id}) => id));
  const granted = boxes.filter(
    ({owner, parents}) =>
      users.has(owner) && parents.every(parent => there.has(parent)),
  );
  return granted.map(({id, owner}) => ({user: owner, box: id}));
}

// The boxes.

/**
 * Grant a box that was just recorded its caps. Its maker is the box it is made
 * for, or its user. The box gets each cap that a box has by default and its
 * maker holds. It gets those `asked` grants too, which its maker and `by`, who
 * makes it, must both hold. It does not get those `asked` revokes. Its maker's
 * line is granted the cap that manages it.
 */
export async function grantBox(
  records: Records,
  naming: Naming,
  {id, owner, parents}: Pick<BoxRecord, 'id' | 'owner' | 'parents'>,
  by: Principal,
  asked: AskedCaps,
): Promise<void> {
  const maker: Principal = {user: owner, box: parents[0]};
  const holder: Principal = {user: owner, box: id};
  const defaults = await records.caps.boxDefaultsHeldBy(maker);
  await records.caps.grant(holder, defaults);
  for (const name of asked.grant) {
    const cap = await naming.capOf(by, maker, name);
    const key = await keyToMakeWith(records, by, maker, cap);
    await records.caps.grant(holder, [key]);
  }
  for (const name of asked.revoke) {
    const {record} = await naming.capOf(by, maker, name);
    if (record !== undefined) await records.caps.revoke(holder, record.key);
  }
  await grantOwnInstance(records, BOX_CLASS, id, maker);
}

/**
 * The key of `cap`, which `by` asks a box made for `maker` to have: a singular
 * cap that both hold.
 */
async function keyToMakeWith(
  records: Records,
  by: Principal,
  maker: Principal,
  cap: NamedCap,
): Promise<number> {
  const name = capName(cap);
  if (cap.param !== undefined) {
    throw new ConnectError(
      `fleet: a box is made with singular caps alone, not ${name}`,
      Code.InvalidArgument,
    );
  }
  const what = `making a box with ${name}`;
  await needGranted(records, by, cap, what);
  return await needGranted(records, maker, cap, `${what} for it`);
}

/** Drop the cap that manages box `id`, `fleet:box/<id>`, as the box goes. */
export async function dropBoxCap(records: Records, id: string): Promise<void> {
  await dropOwnInstance(records, BOX_CLASS, id);
}

// The volumes.

/**
 * Create the cap that holds a volume that was just recorded, and grant it to
 * the line of its maker.
 */
export async function grantVolume(
  records: Records,
  id: string,
  maker: Principal,
): Promise<void> {
  await grantOwnInstance(records, VOLUME_CLASS, id, maker);
}

/** Drop the cap that holds volume `id`, `fleet:volume/<id>`, as it goes. */
export async function dropVolumeCap(
  records: Records,
  id: string,
): Promise<void> {
  await dropOwnInstance(records, VOLUME_CLASS, id);
}

// The gateway's own instances.

/** Create an instance of the gateway's own, and grant it to `maker`'s line. */
async function grantOwnInstance(
  records: Records,
  className: string,
  param: string,
  maker: Principal,
): Promise<void> {
  const fleet = await fleetSpace(records);
  const instance = {param, user: maker.user};
  const cap = await records.caps.addInstance(fleet, className, instance);
  await grantLine(records, maker, cap);
}

/** Drop an instance of the gateway's own, whoever holds it. */
async function dropOwnInstance(
  records: Records,
  className: string,
  param: string,
): Promise<void> {
  const fleet = await fleetSpace(records);
  const cap = await records.caps.get(fleet, className, param);
  if (cap !== undefined) await records.caps.delete(cap.key);
}

/** The key of the gateway's own `fleet`, declared as the gateway opens. */
async function fleetSpace(records: Records): Promise<number> {
  const space = await records.spaces.get({service: FLEET_SERVICE});
  if (space === undefined) {
    throw new Error("fleet: the gateway's own caps are not declared");
  }
  return space.key;
}

// Any holder.

/**
 * Grant `cap` to the line of `holder`, which must be there: the holder, its
 * user, and the boxes it was made for, on up, that are still there.
 */
export async function grantLine(
  records: Records,
  holder: Principal,
  cap: number,
): Promise<void> {
  const {user, box} = holder;
  await records.caps.grant({user}, [cap]);
  if (box === undefined) return;
  await records.caps.grant(holder, [cap]);
  for (const parent of await records.boxes.parentsThere(box)) {
    await records.caps.grant({user, box: parent}, [cap]);
  }
}

/**
 * The key of `cap`, refused unless it was granted to `holder`. Its service need
 * not be registered. `what` says, in the refusal, what needs the cap.
 */
export async function needGranted(
  records: Records,
  holder: Principal,
  cap: NamedCap,
  what: string,
): Promise<number> {
  const key = cap.record?.key;
  if (key === undefined || !(await records.caps.isGranted(holder, key))) {
    throw noCap(holder, capName(cap), what);
  }
  return key;
}
