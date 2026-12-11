/**
 * The TAUs registered with the gateway, each an agent of its service `tau`
 * (./front.ts), by the name it was registered as: each kept as its directory,
 * `<name>/` in the home's `taus`, read from its archive as tau reads one,
 * checked as it comes, and replacing a TAU registered by that name whole.
 * They are the gateway's, any user's to register, run, and drop.
 * @module @sleepymug/fleet-gateway/agents/taus
 */

import {existsSync} from 'node:fs';
import {mkdir, mkdtemp, readdir, rename, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {Code, ConnectError} from '@connectrpc/connect';
import {AGENT_NAME} from '@sleepymug/arun';
import {loadTau, type Tau, unpackTau} from '@sleepymug/tau/format';
import {messageOf} from '../util/error.ts';

/** The TAUs registered, in their folder. */
export class TauStore {
  constructor(private readonly dir: string) {}

  /**
   * Keep the TAU `archive` carries as the agent `name`, replacing one kept by
   * that name; a TAU that breaks tau's spec is refused, `invalid_argument`.
   */
  async register(
    name: string,
    archive: AsyncIterable<Uint8Array>,
  ): Promise<void> {
    await mkdir(this.dir, {recursive: true, mode: 0o700});
    // Read beside the TAUs, and moved in once whole: a name no TAU can have.
    const staging = await mkdtemp(join(this.dir, '.staging-'));
    try {
      try {
        await unpackTau(archive, join(staging, 'tau'));
      } catch (error) {
        throw new ConnectError(
          `fleet: the TAU ${name} is refused: ${messageOf(error)}`,
          Code.InvalidArgument,
        );
      }
      const at = join(this.dir, name);
      if (existsSync(at)) await rename(at, join(staging, 'replaced'));
      await rename(join(staging, 'tau'), at);
    } finally {
      await rm(staging, {recursive: true, force: true});
    }
  }

  /** Drop the TAU kept as `name`; one not kept is `not_found`. */
  async unregister(name: string): Promise<void> {
    const at = join(this.dir, name);
    if (!AGENT_NAME.test(name) || !existsSync(at)) throw noTau(name);
    await rm(at, {recursive: true, force: true});
  }

  /** The names of the TAUs kept, in order. */
  async names(): Promise<string[]> {
    let entries: string[];
    try {
      entries = await readdir(this.dir);
    } catch {
      return [];
    }
    return entries.filter(entry => AGENT_NAME.test(entry)).sort();
  }

  /** The TAU kept as `name`; undefined for none. */
  find(name: string): Tau | undefined {
    const at = join(this.dir, name);
    return AGENT_NAME.test(name) && existsSync(at) ? loadTau(at) : undefined;
  }
}

/** A refusal: no TAU is kept as `name`. */
function noTau(name: string): ConnectError {
  return new ConnectError(
    `fleet: no TAU is registered as ${name}`,
    Code.NotFound,
  );
}
