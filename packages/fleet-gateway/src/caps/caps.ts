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
    if (kept === undefined) return;
    for (const [holder, held] of Object.entries(kept.grants)) {
      const box = holder.startsWith('box:') ? holder.slice(4) : undefined;
      if (box === undefined || this.boxes.has(box)) {
        this.grants.set(holder, new Set(held));
      }
    }
    for (const [key, user] of Object.entries(kept.instances)) {
      const box = key.startsWith(boxKey(''))
        ? key.slice(boxKey('').length)
        : '';
      if (box === '' || this.boxes.has(box)) {
        this.instances.set(key, user);
      } else {
        this.dropKey(key);
      }
    }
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
    return (
      space !== undefined &&
      classOf(space, cap.class) !== undefined &&
      this.grants
        .get(holderKey(holder))
        ?.has(capKey(space, cap.class, cap.param)) === true
    );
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
    return [...(this.grants.get(holderKey(holder)) ?? [])]
      .filter(key => key.startsWith(prefix))
      .map(key => key.slice(prefix.length))
      .filter(name => classOf(space, name.split('/')[0] ?? '') !== undefined)
      .sort();
  }

  /**
   * The caps `holder` holds, of the services its user's names resolve to
   * ({@link named}), by name, each with what its class lets it do.
   */
  list(holder: Principal): HeldCap[] {
    return this.reached(holder.id)
      .flatMap(space => {
        const registered =
          this.deps.resolve(space.service, holder.id) !== undefined;
        return this.heldOf(holder, space).map(name => ({
          cap: `${space.service}:${name}`,
          description:
            classOf(space, name.split('/')[0] ?? '')?.description ?? '',
          registered,
        }));
      })
      .sort((a, b) => (a.cap < b.cap ? -1 : a.cap > b.cap ? 1 : 0));
  }

  /**
   * The services whose `call` `holder` holds, of those its user's names
   * resolve to ({@link named}): the gateway's own first, then its user's, then
   * the public ones, each by name.
   */
  callsOf(holder: Principal): Space[] {
    const held = this.grants.get(holderKey(holder));
    return this.reached(holder.id)
      .filter(
        space =>
          classOf(space, 'call') !== undefined &&
          held?.has(capKey(space, 'call')) === true,
      )
      .sort(
        (a, b) =>
          rank(a) - rank(b) ||
          (a.service < b.service ? -1 : a.service > b.service ? 1 : 0),
      );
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
    this.grants.get(holderKey(to))?.delete(capKey(space, cap.class, cap.param));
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
    if (cap.param === undefined) {
      throw new ConnectError(
        `fleet: ${name} names no instance: <service>:<class>/<param>`,
        Code.InvalidArgument,
      );
    }
    const key = capKey(space, cap.class, cap.param);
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
    if (cap.param === undefined) {
      throw new ConnectError(
        `fleet: ${name} names no instance: <service>:<class>/<param>`,
        Code.InvalidArgument,
      );
    }
    this.dropKey(capKey(space, cap.class, cap.param));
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
    if (
      !this.holds(by, {service: FLEET_SERVICE, class: 'box', param: to.box})
    ) {
      throw noBox(to.box);
    }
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
    if (this.admin !== admin) {
      const was = this.admin;
      this.admin = admin;
      if (was !== undefined && this.users.has(was)) {
        for (const space of this.spacesOf(was)) {
          for (const of of space.classes) {
            if (of.defaults?.admin !== true || of.defaults.user) continue;
            const key = capKey(space, of.name);
            for (const held of this.heldBy(was)) {
              held.delete(key);
            }
          }
        }
        this.grantDefaults(was, this.spacesOf(was));
      }
      if (admin !== undefined && this.users.has(admin)) {
        this.grantDefaults(admin, this.spacesOf(admin));
      }
    }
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
    const kept = (of: CapClassSpec): boolean =>
      known.some(
        ({name, defaults}) =>
          name === of.name &&
          (defaults === undefined) === (of.defaults === undefined),
      );
    for (const of of known) {
      if (space.classes.some(each => each.name === of.name && kept(each))) {
        continue;
      }
      const gone = capKey(space, of.name);
      const isGone = (cap: string): boolean =>
        cap === gone || cap.startsWith(`${gone}/`);
      for (const held of this.grants.values()) {
        for (const cap of [...held]) {
          if (isGone(cap)) held.delete(cap);
        }
      }
      for (const cap of [...this.instances.keys()]) {
        if (isGone(cap)) this.instances.delete(cap);
      }
    }
    this.spaces.set(spaceKey(space), space);
    this.last.set(nameKey(space), spaceKey(space));
    const fresh = [{...space, classes: space.classes.filter(of => !kept(of))}];
    for (const user of this.users) {
      if (space.user === undefined || space.user === user) {
        this.grantDefaults(user, fresh);
      }
    }
    for (const box of this.boxes.values()) {
      if (space.user === undefined || space.user === box.owner) {
        this.boxDefaults(box, fresh);
      }
    }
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
    const explicit = grant.map(name => {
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
    });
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
      this.grants.get(holderKey(holder))?.delete(key);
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
    for (const [key, space] of [...this.spaces]) {
      if (nameKey(space) !== nameKey(name)) continue;
      this.spaces.delete(key);
      const isIts = (cap: string): boolean => cap.startsWith(`${key}:`);
      for (const held of this.grants.values()) {
        for (const cap of [...held].filter(isIts)) {
          held.delete(cap);
        }
      }
      for (const cap of [...this.instances.keys()].filter(isIts)) {
        this.instances.delete(cap);
      }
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

  /**
   * The service `service` user `user`'s names resolve to: the one registered
   * now, or, with none, the one declared last by the name, the user's own
   * private one, else the public one.
   */
  private named(service: string, user: string): Space | undefined {
    const last = (name: Pick<Space, 'service' | 'user'>): Space | undefined =>
      this.spaces.get(this.last.get(nameKey(name)) ?? '');
    return (
      this.deps.resolve(service, user) ??
      last({service, user}) ??
      last({service})
    );
  }

  /** The services `user`'s names resolve to ({@link named}), one a name. */
  private reached(user: string): Space[] {
    const names = new Set(this.spacesOf(user).map(({service}) => service));
    return [...names].flatMap(name => this.named(name, user) ?? []);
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
      (by.box === undefined
        ? this.deps.served(cap.service, by.id)
        : undefined) ?? this.named(cap.service, to.id);
    return {space: checked(space, cap, name), cap};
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
    if (this.grants.get(holderKey(holder))?.has(key) !== true) {
      throw noCap(holder, name, what);
    }
  }

  /** The cap `name`, of a service `by`'s server serves now. */
  private servedBy(by: Principal, name: string): {space: Space; cap: CapName} {
    const cap = parseName(name);
    const space =
      by.box === undefined ? this.deps.served(cap.service, by.id) : undefined;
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
      (space.user === undefined || space.user === to.id)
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
    const box =
      holder.box === undefined ? undefined : this.boxes.get(holder.box);
    const boxes =
      box === undefined
        ? []
        : [box.id, ...(box.parents ?? [])].filter(id => this.boxes.has(id));
    return [...boxes.map(id => ({id: holder.id, box: id})), {id: holder.id}];
  }

  /** What `user` and each of its boxes hold. */
  private heldBy(user: string): Array<Set<string>> {
    return [
      {id: user},
      ...[...this.boxes.values()]
        .filter(({owner}) => owner === user)
        .map(({id}) => ({id: user, box: id})),
    ].flatMap(holder => this.grants.get(holderKey(holder)) ?? []);
  }

  /** The services declared so far whose caps `user`'s holders may hold. */
  private spacesOf(user: string): Space[] {
    return [...this.spaces.values()].filter(
      space => space.user === undefined || space.user === user,
    );
  }

  /** Grant user `user` the defaults of its kind, of `spaces`. */
  private grantDefaults(user: string, spaces: readonly Space[]): void {
    const admin = this.admin === user;
    for (const space of spaces) {
      for (const of of space.classes) {
        if (of.defaults === undefined) continue;
        if (admin ? of.defaults.admin : of.defaults.user) {
          this.add({id: user}, capKey(space, of.name));
        }
      }
    }
  }

  /** Grant box `box` the defaults its maker holds, of `spaces`. */
  private boxDefaults(box: CapBox, spaces: readonly Space[]): void {
    const holder = {id: box.owner, box: box.id};
    const maker = this.makerOf(box);
    for (const space of spaces) {
      for (const of of space.classes) {
        if (of.defaults?.box !== true) continue;
        const key = capKey(space, of.name);
        if (this.grants.get(holderKey(maker))?.has(key) === true) {
          this.add(holder, key);
        }
      }
    }
  }

  private add(holder: Principal, key: string): void {
    const held = this.grants.get(holderKey(holder)) ?? new Set<string>();
    this.grants.set(holderKey(holder), held);
    held.add(key);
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
    for (const held of this.grants.values()) {
      held.delete(key);
    }
  }

  /** Keep what is held now, after what is kept before. */
  private save(): Promise<void> {
    return this.writes.run(() => this.write());
  }

  private async write(): Promise<void> {
    const file: CapsFile = {
      grants: Object.fromEntries(
        [...this.grants]
          .filter(([, held]) => held.size > 0)
          .map(([holder, held]) => [holder, [...held].sort()]),
      ),
      instances: Object.fromEntries(this.instances),
      spaces: Object.fromEntries(this.spaces),
      last: Object.fromEntries(this.last),
      users: [...this.users].sort(),
      ...(this.admin === undefined ? {} : {admin: this.admin}),
    };
    await mkdir(dirname(this.deps.file), {recursive: true, mode: 0o700});
    await writeFile(
      `${this.deps.file}.new`,
      `${JSON.stringify(file, null, 2)}\n`,
      {mode: 0o600},
    );
    await rename(`${this.deps.file}.new`, this.deps.file);
  }
}

/** A space's place in a box's services: the gateway's own, private, public. */
function rank(space: Space): number {
  return space.server === undefined ? 0 : space.user === undefined ? 2 : 1;
}

/** The class `of` of `space`'s, if it declares it. */
function classOf(space: Space, of: string): CapClassSpec | undefined {
  return space.classes.find(({name}) => name === of);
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
  if ((of.defaults === undefined) !== (cap.param !== undefined)) {
    throw new ConnectError(
      of.defaults === undefined
        ? `fleet: ${name} is a class of instances, each <service>:<class>/<param>`
        : `fleet: ${name} is a singular cap, which names no param`,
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
