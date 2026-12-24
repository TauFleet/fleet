/**
 * Users and their tokens in a file of the gateway's host, `users.json` in its
 * home unless named: the SHA-256 of each user's tokens, by the token's name,
 * never the token itself, which is said once, as it is made; the gateway's
 * admin, by its id; and the id of each user removed, which no user added
 * later takes, since the boxes it made are still stamped with it. The file
 * is checked as
 * it is read, and changed under its lock, `users.json.lock`, each change
 * written whole and renamed into place; it is read again once it changes, so
 * a token removed is known no more from the next call on, the gateway not
 * restarted. It is this authenticator's alone: another keeps its users where
 * it will.
 * @module @sleepymug/fleet-gateway/auth/file
 */

import {randomBytes} from 'node:crypto';
import {
  type FileHandle,
  mkdir,
  open,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import {dirname} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {messageOf} from '../util/error.ts';
import {hashOf} from '../util/hash.ts';
import {compareText} from '../util/order.ts';
import {fields, text} from '../util/shape.ts';
import type {Authenticator} from './authenticator.ts';
import {USER_ID, type User} from './principal.ts';

/** A token, as the file keeps it. */
interface TokenRecord {
  name: string;
  /** The token's SHA-256, in hex. */
  sha256: string;
  /** When it was made, as an ISO date. */
  createdAt: string;
}

/** A user there, or one removed, its id kept, when, as an ISO date. */
type UserRecord = {tokens: TokenRecord[]} | {removed: string};

/** The file. */
interface UsersFile {
  /** The gateway's admin, by its id. */
  admin?: string;
  users: Record<string, UserRecord>;
}

/**
 * A user, as `list` says it: whether it is the admin, and its tokens by their
 * names alone, or, one removed, when.
 */
export type UserEntry =
  | {
      readonly id: string;
      readonly admin: boolean;
      readonly tokens: ReadonlyArray<{name: string; createdAt: string}>;
    }
  | {readonly id: string; readonly removed: string};

/** How long a write waits for another's lock before it gives up. */
const LOCK_WAIT_MS = 2000;

/** The users in a file, and the authenticator of their tokens. */
export class FileUsers implements Authenticator {
  /**
   * The users by their tokens' hashes, and the admin, as the file was last
   * read.
   */
  private known:
    {changed: string; byHash: Map<string, User>; admin?: string} | undefined;

  constructor(
    /** The file, made as the first user is added. */
    readonly path: string,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async authenticate(token: string): Promise<User | undefined> {
    const {byHash} = await this.current();
    return byHash.get(hashOf(token));
  }

  async admin(): Promise<string | undefined> {
    const {admin} = await this.current();
    return admin;
  }

  /** What the file says now, read again once it changed. */
  private async current(): Promise<{
    byHash: Map<string, User>;
    admin?: string;
  }> {
    // Each write is a file of its own, renamed into place.
    const changed = await stat(this.path).then(
      info => `${info.ino}:${info.mtimeMs}`,
      () => '',
    );
    if (this.known?.changed !== changed) {
      const file = await this.read();
      this.known = {changed, byHash: byHashOf(file.users), admin: file.admin};
    }
    return this.known;
  }

  /** Every user, by its id, those removed too. */
  async list(): Promise<UserEntry[]> {
    const file = await this.read();
    const users = Object.entries(file.users);
    users.sort(([a], [b]) => compareText(a, b));
    return users.map(([id, user]) => entryOf(id, user, file.admin === id));
  }

  /**
   * Add a user, the admin if `admin`, in place of any other, or make one
   * there the admin; never one removed, whose id is not taken again, since
   * what it made is still stamped with it.
   */
  async setUser(id: string, admin = false): Promise<void> {
    if (!USER_ID.test(id)) {
      throw new Error(
        `fleet: a user's id is lowercase letters, digits, ., _ and -, not ${JSON.stringify(id)}`,
      );
    }
    await this.change(file => {
      const user = file.users[id];
      if (user !== undefined && 'removed' in user) {
        throw new Error(
          `fleet: ${id} was removed, and its id is not taken again, the boxes it made stamped with it: add the user by another id`,
        );
      }
      file.users[id] = {tokens: user?.tokens ?? []};
      if (admin) file.admin = id;
    });
  }

  /**
   * Remove a user, and its tokens with it, keeping its id, removed, so that
   * no user added later takes it.
   */
  async removeUser(id: string): Promise<void> {
    await this.change(file => {
      this.userIn(file, id);
      file.users[id] = {removed: this.now().toISOString()};
      if (file.admin === id) delete file.admin;
    });
  }

  /** Make a token of user `id`'s, by `name`, and give it, said this once. */
  async createToken(id: string, name: string): Promise<string> {
    const token = `fleet_${randomBytes(32).toString('base64url')}`;
    await this.change(file => {
      const user = this.userIn(file, id);
      if (user.tokens.some(token => token.name === name)) {
        throw new Error(`fleet: ${id} has a token named ${name}`);
      }
      user.tokens.push({
        name,
        sha256: hashOf(token),
        createdAt: this.now().toISOString(),
      });
    });
    return token;
  }

  /** Remove user `id`'s token `name`, which is known no more. */
  async removeToken(id: string, name: string): Promise<void> {
    await this.change(file => {
      const user = this.userIn(file, id);
      if (!user.tokens.some(token => token.name === name)) {
        throw new Error(`fleet: ${id} has no token named ${name}`);
      }
      user.tokens = user.tokens.filter(token => token.name !== name);
    });
  }

  private userIn(file: UsersFile, id: string): {tokens: TokenRecord[]} {
    const user = file.users[id];
    if (user === undefined) throw new Error(`fleet: no user ${id}`);
    if ('removed' in user) throw new Error(`fleet: ${id} was removed`);
    return user;
  }

  /**
   * Read the file, change it with `edit`, and write it, holding its lock
   * throughout, so that a change made beside it is never lost.
   */
  private async change(edit: (file: UsersFile) => void): Promise<void> {
    await mkdir(dirname(this.path), {recursive: true, mode: 0o700});
    const lock = `${this.path}.lock`;
    const held = await this.lock(lock);
    try {
      const file = await this.read();
      edit(file);
      await this.write(file);
    } finally {
      await held.close();
      await rm(lock, {force: true});
    }
  }

  /** Take the lock `lock`, a file made only if none is there. */
  private async lock(lock: string): Promise<FileHandle> {
    const until = Date.now() + LOCK_WAIT_MS;
    for (;;) {
      try {
        return await open(lock, 'wx', 0o600);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      }
      if (Date.now() >= until) {
        throw new Error(
          `fleet: ${lock} is there, the lock of the users' file: another command changes it, or one that ended before it was done left it; remove it once none runs`,
        );
      }
      await sleep(25);
    }
  }

  /** The file, checked; none there has no users. */
  private async read(): Promise<UsersFile> {
    let source: string;
    try {
      source = await readFile(this.path, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return {users: {}};
      }
      throw error;
    }
    try {
      return usersFileOf(JSON.parse(source));
    } catch (error) {
      throw new Error(
        `fleet: the users' file ${this.path}: ${messageOf(error)}`,
      );
    }
  }

  /**
   * Write the file whole, or not at all, its owner's alone, through a file
   * of this write's own.
   */
  private async write(file: UsersFile): Promise<void> {
    const next = `${this.path}.${randomBytes(6).toString('hex')}.new`;
    try {
      await writeFile(next, `${JSON.stringify(file, null, 2)}\n`, {
        mode: 0o600,
        flag: 'wx',
      });
      await rename(next, this.path);
    } finally {
      await rm(next, {force: true});
    }
  }
}

/** The users by their tokens' hashes, but those removed, who have none. */
function byHashOf(users: UsersFile['users']): Map<string, User> {
  const byHash = new Map<string, User>();
  for (const [id, user] of Object.entries(users)) {
    if ('removed' in user) continue;
    for (const {sha256} of user.tokens) {
      byHash.set(sha256, {id});
    }
  }
  return byHash;
}

/** User `id`, as `list` says it, its tokens' hashes left out. */
function entryOf(id: string, user: UserRecord, admin: boolean): UserEntry {
  if ('removed' in user) return {id, removed: user.removed};
  const tokens = user.tokens.map(({name, createdAt}) => ({name, createdAt}));
  return {id, admin, tokens};
}

/** The file `value` is, as JSON parsed, checked. */
function usersFileOf(value: unknown): UsersFile {
  const top = fields(value, 'it', ['admin', 'users']);
  const {admin, users} = top;
  if (typeof users !== 'object' || users === null || Array.isArray(users)) {
    throw new Error('users is no mapping');
  }
  const file: UsersFile = {users: {}};
  for (const [id, user] of Object.entries(users)) {
    if (!USER_ID.test(id)) {
      throw new Error(
        `a user's id is lowercase letters, digits, ., _ and -, not ${JSON.stringify(id)}`,
      );
    }
    file.users[id] = userOf(user, `users.${id}`);
  }
  if (admin !== undefined) {
    const id = text(admin, 'admin');
    const user = file.users[id];
    if (user === undefined || 'removed' in user) {
      throw new Error(`admin is ${JSON.stringify(id)}, which is no user there`);
    }
    file.admin = id;
  }
  return file;
}

function userOf(value: unknown, what: string): UserRecord {
  const user = fields(value, what, ['tokens', 'removed']);
  if (user.removed !== undefined) {
    if (user.tokens !== undefined) {
      throw new Error(`${what}, removed, has no tokens`);
    }
    return {removed: date(user.removed, `${what}.removed`)};
  }
  if (!Array.isArray(user.tokens)) {
    throw new Error(`${what}.tokens is a list`);
  }
  return {
    tokens: user.tokens.map((token: unknown, index) => {
      const where = `${what}.tokens[${index}]`;
      const {name, sha256, createdAt} = fields(token, where, [
        'name',
        'sha256',
        'createdAt',
      ]);
      if (typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/u.test(sha256)) {
        throw new Error(`${where}.sha256 is a SHA-256, in hex`);
      }
      return {
        name: text(name, `${where}.name`),
        sha256,
        createdAt: date(createdAt, `${where}.createdAt`),
      };
    }),
  };
}

/** `value`, an ISO date. */
function date(value: unknown, what: string): string {
  const said = text(value, what);
  if (Number.isNaN(Date.parse(said))) {
    throw new Error(`${what} is an ISO date, not ${said}`);
  }
  return said;
}
