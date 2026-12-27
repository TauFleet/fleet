/**
 * The credentials the gateway keeps for its models (./models.ts), each scope's
 * in a file of its own, a user's or the public one, as pi-ai's
 * `CredentialStore`: by each provider's id, the one credential of it, as
 * pi's `auth.json` has them. The file is its user's alone, mode 0600, in a
 * folder that is too, and written whole to a file of its own, then renamed
 * into place. The gateway alone writes it: what it holds is kept in memory
 * once read, each provider's changes made one after another, as pi-ai has a
 * store's, and the file written after each.
 * @module @sleepymug/fleet-gateway/models/credentials
 */

import {mkdir, readFile, rename, rm, writeFile} from 'node:fs/promises';
import {dirname} from 'node:path';
import type {
  AuthOperationOptions,
  Credential,
  CredentialInfo,
  CredentialStore,
} from '@earendil-works/pi-ai';
import {messageOf} from '../util/error.ts';
import {Queue} from '../util/queue.ts';

/** A scope's credentials, in a file of its own. */
export class FileCredentials implements CredentialStore {
  private held: Promise<Map<string, Credential>> | undefined;
  /** Each provider's changes, one after another. */
  private readonly changes = new Map<string, Queue>();
  /** The file's writes, one after another. */
  private readonly writes = new Queue();

  /** @param path - the file, made with its folder when it is first written. */
  constructor(readonly path: string) {}

  async read(
    providerId: string,
    options?: AuthOperationOptions,
  ): Promise<Credential | undefined> {
    options?.signal?.throwIfAborted();
    const held = await this.load();
    return held.get(providerId);
  }

  async list(options?: AuthOperationOptions): Promise<CredentialInfo[]> {
    options?.signal?.throwIfAborted();
    return [...(await this.load())].map(([providerId, {type}]) => ({
      providerId,
      type,
    }));
  }

  modify(
    providerId: string,
    fn: (current: Credential | undefined) => Promise<Credential | undefined>,
    options?: AuthOperationOptions,
  ): Promise<Credential | undefined> {
    return this.changesOf(providerId).run(async () => {
      options?.signal?.throwIfAborted();
      const held = await this.load();
      const next = await fn(held.get(providerId));
      if (next === undefined) return held.get(providerId);
      held.set(providerId, next);
      await this.save(held);
      return next;
    });
  }

  delete(providerId: string, options?: AuthOperationOptions): Promise<void> {
    return this.changesOf(providerId).run(async () => {
      options?.signal?.throwIfAborted();
      const held = await this.load();
      if (!held.delete(providerId)) return;
      await this.save(held);
    });
  }

  /** Remove the file, and every credential with it, for good. */
  async remove(): Promise<void> {
    await this.writes.run(() => rm(this.path, {force: true}));
  }

  private changesOf(providerId: string): Queue {
    let queue = this.changes.get(providerId);
    if (queue === undefined) {
      queue = new Queue();
      this.changes.set(providerId, queue);
    }
    return queue;
  }

  /** What the file holds, read once; none there holds nothing. */
  private load(): Promise<Map<string, Credential>> {
    this.held ??= (async () => {
      let source: string;
      try {
        source = await readFile(this.path, 'utf8');
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
          return new Map<string, Credential>();
        }
        throw error;
      }
      try {
        return credentialsOf(JSON.parse(source));
      } catch (error) {
        throw new Error(
          `fleet: the credentials ${this.path}: ${messageOf(error)}`,
        );
      }
    })().catch((error: unknown) => {
      this.held = undefined;
      throw error;
    });
    return this.held;
  }

  /** Write what is held, whole, as it is when its turn comes. */
  private save(held: Map<string, Credential>): Promise<void> {
    return this.writes.run(async () => {
      await mkdir(dirname(this.path), {recursive: true, mode: 0o700});
      const next = `${this.path}.new`;
      await writeFile(
        next,
        `${JSON.stringify(Object.fromEntries(held), null, 2)}\n`,
        {mode: 0o600},
      );
      await rename(next, this.path);
    });
  }
}

/** The credentials a file says, checked as pi-ai's: a type each. */
function credentialsOf(value: unknown): Map<string, Credential> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('it is no mapping of providers to credentials');
  }
  const held = new Map<string, Credential>();
  for (const [provider, credential] of Object.entries(value)) {
    const type = (credential as {type?: unknown} | null)?.type;
    if (type !== 'api_key' && type !== 'oauth') {
      throw new Error(
        `the credential of ${provider} is no api_key or oauth one`,
      );
    }
    held.set(provider, credential as Credential);
  }
  return held;
}
