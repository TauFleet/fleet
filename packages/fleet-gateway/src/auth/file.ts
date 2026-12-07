/**
 * Users and their tokens in a file of the gateway's host, `users.json` in its
 * home unless named: each user's role, and the SHA-256 of each of its tokens,
 * by the token's name, never the token itself, which is said once, as it is
 * made. The file is read again once it changes, so a token removed is known
 * no more from the next call on, the gateway not restarted. It is this
 * authenticator's alone: another keeps its users where it will.
 * @module @sleepymug/fleet-gateway/auth/file
 */

import {createHash, randomBytes} from 'node:crypto';
import {mkdir, readFile, rename, stat, writeFile} from 'node:fs/promises';
import {dirname} from 'node:path';
import type {Authenticator} from './authenticator.ts';
import type {Role, User} from './principal.ts';

/** A user's id: lowercase letters, digits, `.`, `_` and `-`. */
export const USER_ID: RegExp = /^[a-z0-9][a-z0-9._-]{0,63}$/u;

/** A token, as the file keeps it. */
interface TokenRecord {
  name: string;
  /** The token's SHA-256, in hex. */
  sha256: string;
  /** When it was made, as an ISO date. */
  createdAt: string;
}

/** The file. */
interface UsersFile {
  users: Record<string, {role: Role; tokens: TokenRecord[]}>;
}

/** A user, as `list` says it: its tokens by their names alone. */
export interface UserEntry {
  id: string;
  role: Role;
  tokens: Array<{name: string; createdAt: string}>;
}

/** The users in a file, and the authenticator of their tokens. */
export class FileUsers implements Authenticator {
  /** The users by their tokens' hashes, as the file was last read. */
  private known: {changed: string; byHash: Map<string, User>} | undefined;

  constructor(
    /** The file, made as the first user is added. */
    readonly path: string,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async authenticate(token: string): Promise<User | undefined> {
    // Each write is a file of its own, renamed into place.
    const changed = await stat(this.path).then(
      info => `${info.ino}:${info.mtimeMs}`,
      () => '',
    );
    if (this.known?.changed !== changed) {
      const byHash = new Map<string, User>();
      for (const [id, {role, tokens}] of Object.entries(
        (await this.read()).users,
      )) {
        for (const {sha256} of tokens) {
          byHash.set(sha256, {id, role});
        }
      }
      this.known = {changed, byHash};
    }
    return this.known.byHash.get(hashOf(token));
  }

  /** Every user, by its id. */
  async list(): Promise<UserEntry[]> {
    return Object.entries((await this.read()).users)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([id, {role, tokens}]) => ({
        id,
        role,
        tokens: tokens.map(({name, createdAt}) => ({name, createdAt})),
      }));
  }

  /** Add a user with `role`, or give one there `role`. */
  async setUser(id: string, role: Role): Promise<void> {
    if (!USER_ID.test(id)) {
      throw new Error(
        `fleet: a user's id is lowercase letters, digits, ., _ and -, not ${JSON.stringify(id)}`,
      );
    }
    const file = await this.read();
    file.users[id] = {role, tokens: file.users[id]?.tokens ?? []};
    await this.write(file);
  }

  /** Remove a user, and its tokens with it. */
  async removeUser(id: string): Promise<void> {
    const file = await this.read();
    this.userIn(file, id);
    delete file.users[id];
    await this.write(file);
  }

  /** Make a token of user `id`'s, by `name`, and give it, said this once. */
  async createToken(id: string, name: string): Promise<string> {
    const file = await this.read();
    const user = this.userIn(file, id);
    if (user.tokens.some(token => token.name === name)) {
      throw new Error(`fleet: ${id} has a token named ${name}`);
    }
    const token = `fleet_${randomBytes(32).toString('base64url')}`;
    user.tokens.push({
      name,
      sha256: hashOf(token),
      createdAt: this.now().toISOString(),
    });
    await this.write(file);
    return token;
  }

  /** Remove user `id`'s token `name`, which is known no more. */
  async removeToken(id: string, name: string): Promise<void> {
    const file = await this.read();
    const user = this.userIn(file, id);
    if (!user.tokens.some(token => token.name === name)) {
      throw new Error(`fleet: ${id} has no token named ${name}`);
    }
    user.tokens = user.tokens.filter(token => token.name !== name);
    await this.write(file);
  }

  private userIn(
    file: UsersFile,
    id: string,
  ): {role: Role; tokens: TokenRecord[]} {
    const user = file.users[id];
    if (user === undefined) throw new Error(`fleet: no user ${id}`);
    return user;
  }

  private async read(): Promise<UsersFile> {
    try {
      return JSON.parse(await readFile(this.path, 'utf8')) as UsersFile;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return {users: {}};
      }
      throw error;
    }
  }

  /** Write the file whole, or not at all, its owner's alone. */
  private async write(file: UsersFile): Promise<void> {
    await mkdir(dirname(this.path), {recursive: true, mode: 0o700});
    await writeFile(`${this.path}.new`, `${JSON.stringify(file, null, 2)}\n`, {
      mode: 0o600,
    });
    await rename(`${this.path}.new`, this.path);
  }
}

/** A token's hash, as the file keeps it. */
function hashOf(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
