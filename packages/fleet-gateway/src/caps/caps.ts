/**
 * The caps (docs/fleet-gateway/caps.md): what each holder may do, a user, as
 * its clients call, or a box, as its programs do, each cap one of a
 * service's classes, the gateway's own among them, as the service's spec
 * declares them, held while it is registered. What a holder holds is what
 * was granted it, each grant written as it is made, never worked out as it
 * is asked: a singular cap by its class's defaults, as its holder is made,
 * or the class first declared, and by those that grant it after; an
 * instance as it is created, to its creator's line, the holder, the boxes it
 * was made for, on up, and its user. The gateway asks whether a call's
 * principal holds a cap, and tells a service the caps its caller holds of
 * it. What is held changes whether the cap's service is registered or not,
 * and is used only while it is; a cap is of one service, by the id its server
 * gives, whatever its name resolves to after.
 * @module @sleepymug/fleet-gateway/caps/caps
 */

import {mkdir, readFile, rename, writeFile} from 'node:fs/promises';
import {dirname} from 'node:path';
import {Code, ConnectError} from '@connectrpc/connect';
import {
  CAP_CLASS,
  capName,
  FLEET_SERVICE,
  parseCap,
  type CapName,
} from '@sleepymug/fleet-protocol/wire';
import type {Principal} from '../auth/principal.ts';
import {noBox} from '../failure.ts';
import {compareText} from '../util/order.ts';
import {Queue} from '../util/queue.ts';

/** Whom a singular cap is granted as it is made. */
export interface CapDefaults {
  /** The gateway's admin, as it becomes the admin. */
  readonly admin: boolean;
  /** Any other user, as the gateway first knows it. */
  readonly user: boolean;
  /** A box, if its maker holds it, the box it is made for, or its user. */
  readonly box: boolean;
}

/** A class of caps, as a spec declares it. */
export interface CapClassSpec {
  /** Its name in its service. */
  readonly name: string;
  /** What holding it lets its holder do, in a sentence. */
  readonly description: string;
  /** Whom it is granted as made, for a singular class; none, parameterized. */
  readonly defaults?: CapDefaults;
}

/**
 * A box, as the caps know it: its user, and its lineage, the box it was made
 * for first, which bounds what it is granted, then that box's, on up.
 */
export interface CapBox {
  readonly id: string;
  readonly owner: string;
  readonly parents?: readonly string[];
}

/**
 * The caps of a service: the gateway's own and a public one by its name, a
 * private one by its user's too.
 */
export interface Space {
  /** Its service's name. */
  readonly service: string;
  /**
   * The id its server gives it, another by its name with another id being
   * another service; none for one that gives none, and the gateway's own.
   */
  readonly id?: string;
  /** The user whose private service it is; none for a public one. */
  readonly user?: string;
  /**
   * The user whose server serves it, which manages its caps; none for the
   * gateway's own, which no server serves.
   */
  readonly server?: string;
  /**
   * The digest of the spec it was declared with last, its client's; none for
   * the gateway's own.
   */
  readonly spec?: string;
  readonly classes: readonly CapClassSpec[];
}

/** A cap a holder holds, as it is listed. */
export interface HeldCap {
  /** Its name. */
  readonly cap: string;
  /** What its class lets its holder do. */
  readonly description: string;
  /** Whether its service is registered now, so that it counts. */
  readonly registered: boolean;
}

/** What the caps are built on: the services registered now. */
export interface CapsDeps {
  /** The file they are kept in. */
  file: string;
  /**
   * The service `service` user `user`'s names resolve to now, its own
   * private one, else the public one, or the gateway's own.
   */
  resolve(service: string, user: string): Space | undefined;
  /** The service `service` user `server`'s server serves now. */
  served(service: string, server: string): Space | undefined;
}

/** What the caps' file holds, as {@link Caps.read} reads it. */
export interface CapsFile {
  /** Each holder's caps, by its key, each cap by its key. */
  readonly grants: Readonly<Record<string, readonly string[]>>;
  /** Each instance, by its key: its user. */
  readonly instances: Readonly<Record<string, string>>;
  /** Each service declared so far, by its key, with its classes then. */
  readonly spaces: Readonly<Record<string, Space>>;
  /** The key of the service declared last by each name, by the name's key. */
  readonly last: Readonly<Record<string, string>>;
  /** The users known so far. */
  readonly users: readonly string[];
  /** The gateway's admin, as it was last known. */
  readonly admin?: string;
}

/** The key of a service's name, a private one's its user's. */
function nameKey({service, user}: Pick<Space, 'service' | 'user'>): string {
  return user === undefined ? service : `${user}/${service}`;
}

/** The key of a space: its service's name and id. */
function spaceKey(space: Pick<Space, 'service' | 'user' | 'id'>): string {
  const name = nameKey(space);
  return space.id === undefined ? name : `${name}#${space.id}`;
}

/** The key of a holder. */
function holderKey(holder: Principal): string {
  return holder.box === undefined ? `user:${holder.id}` : `box:${holder.box}`;
}

/** The key of a cap of a space's. */
function capKey(space: Space, of: string, param?: string): string {
  const key = spaceKey(space);
  return param === undefined ? `${key}:${of}` : `${key}:${of}/${param}`;
}

/** The key of a box's `fleet:box/<id>`. */
function boxKey(id: string): string {
  return `${FLEET_SERVICE}:box/${id}`;
}

/** A refusal: `holder` holds no `cap`, as `what` needs. */
function noCap(holder: Principal, cap: string, what: string): ConnectError {
  return new ConnectError(
    `fleet: ${what} needs ${cap}, which ${holder.box ?? holder.id} does not hold`,
    Code.PermissionDenied,
  );
}

/** The caps: what each holder holds, and the services declared so far. */
export class Caps {
  private readonly grants = new Map<string, Set<string>>();
  private readonly instances = new Map<string, string>();
  private readonly spaces = new Map<string, Space>();
  /** The key of the space declared last by each name, by the name's key. */
  private readonly last = new Map<string, string>();
  private readonly users = new Set<string>();
  private readonly boxes = new Map<string, CapBox>();
  private admin: string | undefined;
  private readonly writes = new Queue();

  /**
   * @param kept - what the caps' file held; none for a gateway's first.
   * @param boxes - every box there is, oldest first: what was held of one
   *     gone is dropped.
   */
  constructor(
    private readonly deps: CapsDeps,
    kept: CapsFile | undefined,
    boxes: readonly CapBox[],
  ) {
    for (const box of boxes) {
      this.boxes.set(box.id, box);
    }
    if (kept !== undefined) this.restore(kept);
  }

  /** What the caps' file `file` holds; none for a file not there. */
  static async read(file: string): Promise<CapsFile | undefined> {
    try {
      return JSON.parse(await readFile(file, 'utf8')) as CapsFile;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw error;
    }
  }

  // What is held.

  /** Whether `holder` holds `cap`, of a service registered now. */
  holds(holder: Principal, cap: CapName): boolean {
    const space = this.deps.resolve(cap.service, holder.id);
    if (space === undefined || classOf(space, cap.class) === undefined) {
      return false;
    }
    return this.isGranted(holder, capKey(space, cap.class, cap.param));
  }

  /** Refuse, unless `holder` holds `cap`; `what` says what needs it. */
  need(holder: Principal, cap: CapName, what: string): void {
    if (!this.holds(holder, cap)) throw noCap(holder, capName(cap), what);
  }

  /**
   * The caps `holder` holds of `space`, each without the service's name, as a
   * service is told its caller's.
   */
  heldOf(holder: Principal, space: Space): string[] {
    const prefix = `${spaceKey(space)}:`;
    const granted = [...(this.grants.get(holderKey(holder)) ?? [])];
    const names = granted
      .filter(key => key.startsWith(prefix))
      .map(key => key.slice(prefix.length));
    const declared = names.filter(
      name => classNamed(space, name) !== undefined,
    );
    return declared.sort();
  }

  /**
   * The caps `holder` holds, of the services its user's names resolve to
   * ({@link named}), by name, each with what its class lets it do.
   */
  list(holder: Principal): HeldCap[] {
    const listed: HeldCap[] = [];
    for (const space of this.reached(holder.id)) {
      const registered =
        this.deps.resolve(space.service, holder.id) !== undefined;
      for (const name of this.heldOf(holder, space)) {
        const cap = `${space.service}:${name}`;
        const description = classNamed(space, name)?.description ?? '';
        listed.push({cap, description, registered});
      }
    }
    return listed.sort((a, b) => compareText(a.cap, b.cap));
  }

  /**
   * The services whose `call` `holder` holds, of those its user's names
   * resolve to ({@link named}): the gateway's own first, then its user's, then
   * the public ones, each by name.
   */
  callsOf(holder: Principal): Space[] {
    const holdsCall = (space: Space): boolean =>
      classOf(space, 'call') !== undefined &&
      this.isGranted(holder, capKey(space, 'call'));
    return this.reached(holder.id).filter(holdsCall).sort(compareSpaces);
  }

  // Granting and revoking, as asked.

  /**
   * Grant `cap` to `to`, as `by` asks: a box `by` manages, holding
   * `fleet:box/<id>`, a cap `by` holds; or, by `cap`'s service's server, any
   * holder of the users it serves, an instance of the holder's user's. Its
   * service need not be registered.
   */
  async grant(by: Principal, to: Principal, name: string): Promise<void> {
    const {space, cap} = this.capOf(by, to, name);
    const key = capKey(space, cap.class, cap.param);
    if (cap.param !== undefined && this.instances.get(key) !== to.id) {
      throw new ConnectError(`fleet: no cap ${name} is there`, Code.NotFound);
    }
    if (!this.serves(by, space, to)) {
      this.needManages(by, to);
      this.needGranted(by, key, name, `granting ${name}`);
    }
    this.add(to, key);
    await this.save();
  }

  /**
   * Revoke `cap` of `to`'s, as `by` asks: a box `by` manages; or, by `cap`'s
   * service's server, any holder of the users it serves.
   */
  async revoke(by: Principal, to: Principal, name: string): Promise<void> {
    const {space, cap} = this.capOf(by, to, name);
    if (!this.serves(by, space, to)) this.needManages(by, to);
    this.drop(to, capKey(space, cap.class, cap.param));
    await this.save();
  }

  /**
   * Create the instance `name` of a parameterized class, as its service's
   * server `by` asks, `to`'s user's, granted to `to`'s line; one there already
   * is granted to it too; one of another user's is refused, so that no cap is
   * two users'.
   */
  async create(by: Principal, name: string, to: Principal): Promise<void> {
    const {space, cap} = this.servedBy(by, name);
    if (!this.serves(by, space, to)) {
      // Another user's box is one not known.
      if (to.box !== undefined) throw noBox(to.box);
      throw new ConnectError(
        `fleet: ${space.service}'s server makes its instances for its user's holders`,
        Code.PermissionDenied,
      );
    }
    const key = instanceKey(space, cap, name);
    const user = this.instances.get(key);
    if (user !== undefined && user !== to.id) {
      throw new ConnectError(
        `fleet: the cap ${name} is another user's`,
        Code.AlreadyExists,
      );
    }
    this.createKey(key, to);
    await this.save();
  }

  /** Destroy the instance `name`, as its service's server `by` asks. */
  async destroy(by: Principal, name: string): Promise<void> {
    const {space, cap} = this.servedBy(by, name);
    this.dropKey(instanceKey(space, cap, name));
    await this.save();
  }

  /**
   * Refuse, unless `by` manages the box `to`, holding its `fleet:box/<id>`;
   * one it does not, as a box not known.
   */
  needManages(by: Principal, to: Principal): void {
    if (to.box === undefined) {
      throw new ConnectError(
        "fleet: a user's caps are its services' to change",
        Code.PermissionDenied,
      );
    }
    const boxCap = {service: FLEET_SERVICE, class: 'box', param: to.box};
    if (!this.holds(by, boxCap)) throw noBox(to.box);
  }

  // As the gateway goes on.

  /**
   * Know `user`, the admin `admin` now, as a call is its: a user known first
   * is granted the defaults of its kind; one that became the admin, the
   * admin's; one no longer the admin, with its boxes, loses what is the
   * admin's alone, and is granted a user's.
   */
  async know(user: string, admin: string | undefined): Promise<void> {
    if (this.users.has(user) && this.admin === admin) return;
    if (this.admin !== admin) this.changeAdmin(admin);
    if (!this.users.has(user)) {
      this.users.add(user);
      this.grantDefaults(user, this.spacesOf(user));
    }
    await this.save();
  }

  /**
   * Declare a service's caps, as it registers: a class declared first is
   * granted, by its defaults, to each holder there is, as if made now; one
   * its spec no longer declares, or declares of another kind, is gone, its
   * grants and instances with it. A service of another id by its name is
   * another, whose own are kept as they are.
   */
  async declare(space: Space): Promise<void> {
    const known = this.spaces.get(spaceKey(space))?.classes ?? [];
    const gone = known.filter(of => !declares(space.classes, of));
    const fresh = space.classes.filter(of => !declares(known, of));
    for (const {name} of gone) {
      this.dropClass(space, name);
    }
    this.spaces.set(spaceKey(space), space);
    this.last.set(nameKey(space), spaceKey(space));
    this.grantToAll({...space, classes: fresh});
    await this.save();
  }

  /**
   * Grant a box made now its caps: each default its maker holds, of every
   * service declared that its user reaches, but those `revoke` names, and
   * those `grant` names, each held by its maker and by `by`, who makes it;
   * and `fleet:box/<id>` to its maker's line.
   */
  async made(
    box: CapBox,
    by: Principal,
    {grant, revoke}: {grant: readonly string[]; revoke: readonly string[]},
  ): Promise<void> {
    const holder = {id: box.owner, box: box.id};
    const maker = this.makerOf(box);
    if (maker.box !== undefined && !this.boxes.has(maker.box)) {
      throw noBox(maker.box);
    }
    const explicit = grant.map(name => this.keyToMakeWith(by, maker, name));
    const without = revoke.map(name => {
      const {space, cap} = this.capOf(by, maker, name);
      return capKey(space, cap.class, cap.param);
    });
    this.boxes.set(box.id, box);
    this.boxDefaults(box, this.spacesOf(box.owner));
    for (const key of explicit) {
      this.add(holder, key);
    }
    for (const key of without) {
      this.drop(holder, key);
    }
    this.createKey(boxKey(box.id), maker);
    await this.save();
  }

  /** Whether a service by the name `name` was declared. */
  knows(name: Pick<Space, 'service' | 'user'>): boolean {
    return this.last.has(nameKey(name));
  }

  /**
   * Forget the services declared by the name `name`, of every id, none
   * registered now: none holds a cap of theirs after, and one declared again
   * is declared first.
   */
  async forget(name: Pick<Space, 'service' | 'user'>): Promise<void> {
    for (const [key, space] of this.spaces) {
      if (nameKey(space) !== nameKey(name)) continue;
      this.spaces.delete(key);
      this.dropWhere(cap => cap.startsWith(`${key}:`));
    }
    this.last.delete(nameKey(name));
    await this.save();
  }

  /** A box is gone: it holds nothing, and its `fleet:box/<id>` is gone. */
  async gone(id: string): Promise<void> {
    this.boxes.delete(id);
    this.grants.delete(holderKey({id: '', box: id}));
    this.dropKey(boxKey(id));
    await this.save();
  }

  // Within.

  /** Take in what the caps' file held, but what was of a box gone since. */
  private restore(kept: CapsFile): void {
    this.restoreGrants(kept.grants);
    this.restoreInstances(kept.instances);
    for (const [key, space] of Object.entries(kept.spaces)) {
      this.spaces.set(key, space);
    }
    for (const [name, key] of Object.entries(kept.last)) {
      this.last.set(name, key);
    }
    for (const user of kept.users) {
      this.users.add(user);
    }
    this.admin = kept.admin;
  }

  private restoreGrants(grants: CapsFile['grants']): void {
    for (const [holder, held] of Object.entries(grants)) {
      const box = afterPrefix(holder, 'box:');
      const isGone = box !== undefined && !this.boxes.has(box);
      if (!isGone) this.grants.set(holder, new Set(held));
    }
  }

  private restoreInstances(instances: CapsFile['instances']): void {
    for (const [key, user] of Object.entries(instances)) {
      const box = afterPrefix(key, boxKey(''));
      const isGone = box !== undefined && !this.boxes.has(box);
      if (isGone) {
        this.dropKey(key);
      } else {
        this.instances.set(key, user);
      }
    }
  }

  /**
   * The service `service` user `user`'s names resolve to: the one registered
   * now, or, with none, the one declared last by the name, the user's own
   * private one, else the public one.
   */
  private named(service: string, user: string): Space | undefined {
    return (
      this.deps.resolve(service, user) ??
      this.declaredLast({service, user}) ??
      this.declaredLast({service})
    );
  }

  /** The service declared last by the name `name`. */
  private declaredLast(
    name: Pick<Space, 'service' | 'user'>,
  ): Space | undefined {
    const key = this.last.get(nameKey(name));
    return key === undefined ? undefined : this.spaces.get(key);
  }

  /** The services `user`'s names resolve to ({@link named}), one a name. */
  private reached(user: string): Space[] {
    const names = new Set(this.spacesOf(user).map(({service}) => service));
    const spaces = [...names].map(name => this.named(name, user));
    return spaces.filter(space => space !== undefined);
  }

  /**
   * The cap `name`, of a service `by`'s server serves, or else of the one
   * `to`'s user's names resolve to ({@link named}).
   */
  private capOf(
    by: Principal,
    to: Principal,
    name: string,
  ): {space: Space; cap: CapName} {
    const cap = parseName(name);
    const space =
      this.servedNow(cap.service, by) ?? this.named(cap.service, to.id);
    return {space: checked(space, cap, name), cap};
  }

  /** The service `service` `by`'s server serves now; none for a box. */
  private servedNow(service: string, by: Principal): Space | undefined {
    return by.box === undefined ? this.deps.served(service, by.id) : undefined;
  }

  /**
   * The key of the cap `name`, which `by` makes a box with, for `maker`: a
   * singular one, which both were granted.
   */
  private keyToMakeWith(by: Principal, maker: Principal, name: string): string {
    const {space, cap} = this.capOf(by, maker, name);
    if (cap.param !== undefined) {
      throw new ConnectError(
        `fleet: a box is made with singular caps alone, not ${name}`,
        Code.InvalidArgument,
      );
    }
    const key = capKey(space, cap.class);
    this.needGranted(by, key, name, `making a box with ${name}`);
    this.needGranted(maker, key, name, `making a box with ${name} for it`);
    return key;
  }

  /** Whether `holder` was granted the cap of key `key`. */
  private isGranted(holder: Principal, key: string): boolean {
    return this.grants.get(holderKey(holder))?.has(key) === true;
  }

  /**
   * Refuse, unless `holder` was granted the cap of key `key`, `name`, its
   * service registered or not; `what` says what needs it.
   */
  private needGranted(
    holder: Principal,
    key: string,
    name: string,
    what: string,
  ): void {
    if (!this.isGranted(holder, key)) throw noCap(holder, name, what);
  }

  /** The cap `name`, of a service `by`'s server serves now. */
  private servedBy(by: Principal, name: string): {space: Space; cap: CapName} {
    const cap = parseName(name);
    const space = this.servedNow(cap.service, by);
    if (space === undefined) {
      throw new ConnectError(
        `fleet: ${cap.service}'s instances are its server's to make, which ${by.box ?? by.id} is not`,
        Code.PermissionDenied,
      );
    }
    return {space: checked(space, cap, name), cap};
  }

  /**
   * Whether `by` is `space`'s server, now, or as it was registered last, which
   * serves `to`'s user.
   */
  private serves(by: Principal, space: Space, to: Principal): boolean {
    return (
      by.box === undefined &&
      space.server === by.id &&
      isReachedBy(space, to.id)
    );
  }

  /**
   * Who `box` was made for, a box, or its user: a maker gone holds nothing,
   * so a box of its is granted nothing more.
   */
  private makerOf(box: CapBox): Principal {
    const maker = box.parents?.[0];
    return maker === undefined ? {id: box.owner} : {id: box.owner, box: maker};
  }

  /** `holder`'s line: it, the boxes it was made for, on up, and its user. */
  private lineOf(holder: Principal): Principal[] {
    const user = {id: holder.id};
    const box =
      holder.box === undefined ? undefined : this.boxes.get(holder.box);
    if (box === undefined) return [user];
    const ids = [box.id, ...(box.parents ?? [])];
    const there = ids.filter(id => this.boxes.has(id));
    return [...there.map(id => ({id: holder.id, box: id})), user];
  }

  /** What `user` and each of its boxes hold. */
  private heldBy(user: string): Array<Set<string>> {
    const boxes = [...this.boxes.values()].filter(({owner}) => owner === user);
    const holders = [{id: user}, ...boxes.map(({id}) => ({id: user, box: id}))];
    const held = holders.map(holder => this.grants.get(holderKey(holder)));
    return held.filter(caps => caps !== undefined);
  }

  /** The services declared so far whose caps `user`'s holders may hold. */
  private spacesOf(user: string): Space[] {
    return [...this.spaces.values()].filter(space => isReachedBy(space, user));
  }

  /**
   * Have `admin` be the admin now: the one before, with its boxes, loses what
   * is the admin's alone, and is granted a user's defaults; the one now, the
   * admin's, if it is known.
   */
  private changeAdmin(admin: string | undefined): void {
    const before = this.admin;
    this.admin = admin;
    if (before !== undefined && this.users.has(before)) {
      this.dropAdminsAlone(before);
      this.grantDefaults(before, this.spacesOf(before));
    }
    if (admin !== undefined && this.users.has(admin)) {
      this.grantDefaults(admin, this.spacesOf(admin));
    }
  }

  /** Take from `user` and its boxes what is the admin's alone by default. */
  private dropAdminsAlone(user: string): void {
    const held = this.heldBy(user);
    for (const space of this.spacesOf(user)) {
      for (const {name, defaults} of space.classes) {
        const isAdminsAlone = defaults?.admin === true && !defaults.user;
        if (isAdminsAlone) dropFrom(held, capKey(space, name));
      }
    }
  }

  /** Grant each user and box there is the defaults of `space`'s it reaches. */
  private grantToAll(space: Space): void {
    for (const user of this.users) {
      if (isReachedBy(space, user)) this.grantDefaults(user, [space]);
    }
    for (const box of this.boxes.values()) {
      if (isReachedBy(space, box.owner)) this.boxDefaults(box, [space]);
    }
  }

  /** Grant user `user` the defaults of its kind, of `spaces`. */
  private grantDefaults(user: string, spaces: readonly Space[]): void {
    const kind = this.admin === user ? 'admin' : 'user';
    for (const space of spaces) {
      for (const {name, defaults} of space.classes) {
        if (defaults?.[kind] === true) {
          this.add({id: user}, capKey(space, name));
        }
      }
    }
  }

  /** Grant box `box` the defaults its maker holds, of `spaces`. */
  private boxDefaults(box: CapBox, spaces: readonly Space[]): void {
    const holder = {id: box.owner, box: box.id};
    const maker = this.makerOf(box);
    for (const space of spaces) {
      for (const {name, defaults} of space.classes) {
        const key = capKey(space, name);
        const isDefault = defaults?.box === true;
        if (isDefault && this.isGranted(maker, key)) this.add(holder, key);
      }
    }
  }

  private add(holder: Principal, key: string): void {
    const held = this.grants.get(holderKey(holder)) ?? new Set<string>();
    this.grants.set(holderKey(holder), held);
    held.add(key);
  }

  private drop(holder: Principal, key: string): void {
    this.grants.get(holderKey(holder))?.delete(key);
  }

  /** Create the instance `key`, `to`'s user's, granted to `to`'s line. */
  private createKey(key: string, to: Principal): void {
    this.instances.set(key, to.id);
    for (const holder of this.lineOf(to)) {
      this.add(holder, key);
    }
  }

  /** Destroy the instance `key`: none holds it after. */
  private dropKey(key: string): void {
    this.instances.delete(key);
    dropFrom(this.grants.values(), key);
  }

  /** Drop the class `name` of `space`'s: its grants, and its instances. */
  private dropClass(space: Space, name: string): void {
    const key = capKey(space, name);
    this.dropWhere(cap => cap === key || cap.startsWith(`${key}/`));
  }

  /** Drop each cap whose key `isGone` says is: no grant or instance is left. */
  private dropWhere(isGone: (key: string) => boolean): void {
    for (const held of this.grants.values()) {
      for (const cap of held) {
        if (isGone(cap)) held.delete(cap);
      }
    }
    for (const cap of this.instances.keys()) {
      if (isGone(cap)) this.instances.delete(cap);
    }
  }

  /** Keep what is held now, after what is kept before. */
  private save(): Promise<void> {
    return this.writes.run(() => this.write());
  }

  private async write(): Promise<void> {
    const holding = [...this.grants].filter(([, held]) => held.size > 0);
    const grants = holding.map(([holder, held]) => [holder, [...held].sort()]);
    const kept: CapsFile = {
      grants: Object.fromEntries(grants),
      instances: Object.fromEntries(this.instances),
      spaces: Object.fromEntries(this.spaces),
      last: Object.fromEntries(this.last),
      users: [...this.users].sort(),
      admin: this.admin,
    };
    const {file} = this.deps;
    const next = `${file}.new`;
    await mkdir(dirname(file), {recursive: true, mode: 0o700});
    await writeFile(next, `${JSON.stringify(kept, null, 2)}\n`, {mode: 0o600});
    await rename(next, file);
  }
}

/** What of `key` is after `prefix`; none for one that does not start so. */
function afterPrefix(key: string, prefix: string): string | undefined {
  return key.startsWith(prefix) ? key.slice(prefix.length) : undefined;
}

/** Drop the cap of key `key` from each of `held`. */
function dropFrom(held: Iterable<Set<string>>, key: string): void {
  for (const caps of held) {
    caps.delete(key);
  }
}

/** Whether `user`'s names may resolve to `space`: a public one, or its own. */
function isReachedBy(space: Space, user: string): boolean {
  return space.user === undefined || space.user === user;
}

/** Whether `classes` has one by `of`'s name, singular if it is, or not. */
function declares(classes: readonly CapClassSpec[], of: CapClassSpec): boolean {
  const same = classes.find(({name}) => name === of.name);
  if (same === undefined) return false;
  return isSingular(same) === isSingular(of);
}

/** Whether a class is one cap, not a class of instances. */
function isSingular(of: CapClassSpec): boolean {
  return of.defaults !== undefined;
}

/** The order of a box's services: by their place, then by name. */
function compareSpaces(a: Space, b: Space): number {
  return rank(a) - rank(b) || compareText(a.service, b.service);
}

/** A space's place in a box's services: the gateway's own, private, public. */
function rank(space: Space): number {
  if (space.server === undefined) return 0;
  return space.user === undefined ? 2 : 1;
}

/** The class `of` of `space`'s, if it declares it. */
function classOf(space: Space, of: string): CapClassSpec | undefined {
  return space.classes.find(({name}) => name === of);
}

/** The class of `space`'s of the cap `name`, `<class>` or `<class>/<param>`. */
function classNamed(space: Space, name: string): CapClassSpec | undefined {
  const [of = ''] = name.split('/');
  return classOf(space, of);
}

/** The key of the instance `cap`, `name`, of `space`'s, which must be one. */
function instanceKey(space: Space, cap: CapName, name: string): string {
  if (cap.param === undefined) {
    throw new ConnectError(
      `fleet: ${name} names no instance: <service>:<class>/<param>`,
      Code.InvalidArgument,
    );
  }
  return capKey(space, cap.class, cap.param);
}

/** The cap `name` names, which must be one. */
function parseName(name: string): CapName {
  const cap = parseCap(name);
  if (cap === undefined) {
    throw new ConnectError(
      `fleet: ${JSON.stringify(name)} is no cap: <service>:<class>, or <service>:<class>/<param>`,
      Code.InvalidArgument,
    );
  }
  return cap;
}

/** `space`, which must declare `cap`'s class, of `cap`'s kind. */
function checked(space: Space | undefined, cap: CapName, name: string): Space {
  const of = space === undefined ? undefined : classOf(space, cap.class);
  if (space === undefined || of === undefined) {
    throw new ConnectError(
      `fleet: no service known here declares ${capName({service: cap.service, class: cap.class})}`,
      Code.NotFound,
    );
  }
  const isInstance = cap.param !== undefined;
  if (isInstance && isSingular(of)) {
    throw new ConnectError(
      `fleet: ${name} is a singular cap, which names no param`,
      Code.InvalidArgument,
    );
  }
  if (!isInstance && !isSingular(of)) {
    throw new ConnectError(
      `fleet: ${name} is a class of instances, each <service>:<class>/<param>`,
      Code.InvalidArgument,
    );
  }
  return space;
}

/** Refuse a class's spec that breaks what a class is. */
export function checkClasses(classes: readonly CapClassSpec[]): void {
  const seen = new Set<string>();
  for (const {name} of classes) {
    if (!CAP_CLASS.test(name)) {
      throw new ConnectError(
        `fleet: ${JSON.stringify(name)} is no class of caps' name: lowercase letters, digits, ., _ and -, a letter first`,
        Code.InvalidArgument,
      );
    }
    if (seen.has(name)) {
      throw new ConnectError(
        `fleet: the class of caps ${name} is declared twice`,
        Code.InvalidArgument,
      );
    }
    seen.add(name);
  }
}
