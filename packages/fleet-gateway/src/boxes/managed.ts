/**
 * One box as the gateway keeps it: its container, through its driver; its
 * helper, once it dials in; its operations, one after another; and what
 * follows its state. A box is started once its container runs, its helper
 * has reached the gateway, and it holds its services' tree, and it runs
 * until it is stopped: the gateway neither starts nor stops a box of its
 * own accord. A box whose container is gone is `gone`, which its owner
 * learns as it next uses it.
 * @module @sleepymug/fleet-gateway/boxes/managed
 */

import {setTimeout as delay} from 'node:timers/promises';
import {create} from '@bufbuild/protobuf';
import {BoxState} from '@sleepymug/fleet-protocol/gateway';
import {InstallRequestSchema} from '@sleepymug/fleet-protocol/box';
import {boxGone, noBox, notStarted} from '../failure.ts';
import type {Platform} from '../platform.ts';
import {messageOf} from '../util/error.ts';
import {Queue} from '../util/queue.ts';
import type {Contents} from './contents.ts';
import type {BoxDriver} from './driver.ts';
import type {HelperLink} from './link.ts';

/**
 * How often a start that waits for the helper checks that the container still
 * runs.
 */
const CHECK_MS = 500;

/** What a box the gateway keeps is built on. */
export interface ManagedDeps {
  id: string;
  driver: BoxDriver;
  platform: Platform;
  /**
   * The tree of the box's services, which its helper installs as it first
   * starts.
   */
  contents: () => Promise<Contents>;
  /**
   * The digest of the tree its helper last installed whole, as its record has
   * it now; none for none.
   */
  installed: string | undefined;
  /**
   * Keep in its record the tree its helper installed whole, or, with none, that
   * it holds none whole.
   */
  keepInstalled: (digest: string | undefined) => Promise<void>;
  /** Told each change of the box's state. */
  onState: (state: BoxState) => void;
}

/** A box the gateway keeps, its operations run one after another. */
export class ManagedBox {
  private current: BoxState = BoxState.STOPPED;
  private link: HelperLink | undefined;
  /** Waiting for the helper to dial in. */
  private readonly linked = new Set<(link: HelperLink) => void>();
  private readonly queue = new Queue();
  private removed = false;
  /** Whether it is being removed, once what runs of its operations is done. */
  private leaving = false;
  /** Gives up the wait for the helper of a start, while there is one. */
  private giveUp: ((reason: Error) => void) | undefined;
  /** The box taken as started, since its helper dialed in, while it is. */
  private taking: Promise<void> = Promise.resolve();
  /** The digest of the tree its helper installed whole; none for none. */
  private installed: string | undefined;

  constructor(private readonly deps: ManagedDeps) {
    this.installed = deps.installed;
  }

  get state(): BoxState {
    return this.current;
  }

  /**
   * The helper, which has dialed in for this box: a start waiting for it has
   * it; otherwise the box runs already, as a gateway before this one left it,
   * and is taken as started once it holds its tree.
   */
  attach(link: HelperLink): void {
    if (this.removed) {
      link.close();
      return;
    }
    this.link?.close();
    this.link = link;
    void link.closed.then(() => {
      void this.detached(link);
    });
    const waiting = [...this.linked];
    this.linked.clear();
    for (const resolve of waiting) {
      resolve(link);
    }
    if (waiting.length === 0 && this.current !== BoxState.STARTING) {
      this.taking = this.queue.run(() => this.take(link));
    }
  }

  /** Take the box, running already, as started, once it holds its tree. */
  private async take(link: HelperLink): Promise<void> {
    if (this.link !== link || this.current === BoxState.STARTED) return;
    this.setState(BoxState.STARTING);
    try {
      await this.provision(link);
      this.setState(BoxState.STARTED);
    } catch (error) {
      this.deps.platform.log(
        `could not take ${this.deps.id} as started: ${messageOf(error)}`,
      );
      link.close();
    }
  }

  /**
   * Settles once what the box does unasked, taking itself as started as its
   * helper dials in, is done, which its helper's tunnel closed ends.
   */
  async settled(): Promise<void> {
    await this.taking;
  }

  /** The helper of the box, started; a box that is not started fails. */
  started(): HelperLink {
    if (this.removed) throw noBox(this.deps.id);
    if (this.current !== BoxState.STARTED || this.link === undefined) {
      throw notStarted(this.deps.id);
    }
    return this.link;
  }

  /** Start the box, if it is not started: it runs until it is stopped. */
  async start(): Promise<void> {
    await this.queue.run(() => this.running());
  }

  /** Stop the box, whatever runs in it; what is in it stays. */
  async stop(): Promise<void> {
    await this.queue.run(() => this.halt());
  }

  /**
   * Remove the box, running or not, then `forget` it; a container removed by
   * other means is let be. A start that waits for the helper is given up, since
   * the helper may never come.
   */
  async remove(forget: () => Promise<void>): Promise<void> {
    this.leaving = true;
    this.giveUp?.(noBox(this.deps.id));
    try {
      await this.queue.run(() => this.discard(forget));
    } finally {
      this.leaving = false;
    }
  }

  /** Remove the box, in one of its operations. */
  private async discard(forget: () => Promise<void>): Promise<void> {
    if (this.removed) return;
    const {id, driver} = this.deps;
    await driver.remove(id).catch(async (error: unknown) => {
      if ((await driver.state(id)) !== 'missing') throw error;
    });
    await forget();
    this.removed = true;
    this.link?.close();
    this.link = undefined;
  }

  /**
   * The box's helper, the box started first if it is not: its container, its
   * helper's dialing in, and its tree.
   */
  private async running(): Promise<HelperLink> {
    if (this.removed) throw noBox(this.deps.id);
    if (this.current === BoxState.STARTED && this.link !== undefined) {
      return this.link;
    }
    const state = await this.deps.driver.state(this.deps.id);
    if (state === 'missing') {
      this.setState(BoxState.GONE);
      throw boxGone(this.deps.id);
    }
    this.setState(BoxState.STARTING);
    try {
      const dialed =
        this.link !== undefined
          ? Promise.resolve(this.link)
          : new Promise<HelperLink>(resolve => {
              this.linked.add(resolve);
            });
      if (state !== 'running') await this.deps.driver.start(this.deps.id);
      const link = await this.helper(dialed);
      await this.provision(link);
      this.setState(BoxState.STARTED);
      return link;
    } catch (error) {
      this.linked.clear();
      await this.deps.driver.stop(this.deps.id).catch(() => {});
      this.setState(BoxState.STOPPED);
      throw error;
    }
  }

  /**
   * The helper once it dials in. The start fails if the container stops before
   * then, or the box is being removed.
   */
  private async helper(dialed: Promise<HelperLink>): Promise<HelperLink> {
    if (this.leaving) throw noBox(this.deps.id);
    const givenUp = new Promise<never>((_, reject) => {
      this.giveUp = reject;
    });
    let waiting = true;
    const exited = (async () => {
      while (waiting) {
        await delay(CHECK_MS);
        if (
          waiting &&
          (await this.deps.driver.state(this.deps.id)) !== 'running'
        ) {
          throw new Error(
            `fleet: the container of ${this.deps.id} stopped before its helper reached the gateway`,
          );
        }
      }
      return undefined as never;
    })();
    try {
      return await Promise.race([dialed, exited, givenUp]);
    } finally {
      waiting = false;
      this.giveUp = undefined;
      exited.catch(() => {});
    }
  }

  /** Give the box its tree, unless it holds it already. */
  private async provision(link: HelperLink): Promise<void> {
    const contents = await this.deps.contents();
    if (this.installed === contents.digest) return;
    async function* parts() {
      for await (const chunk of contents.archive()) {
        yield create(InstallRequestSchema, {chunk});
      }
    }
    // Forgotten first, so that a tree cut short is installed again.
    await this.setInstalled(undefined);
    await link.provision.install(parts());
    await this.setInstalled(contents.digest);
  }

  private async setInstalled(digest: string | undefined): Promise<void> {
    await this.deps.keepInstalled(digest);
    this.installed = digest;
  }

  /** Stop the box, in one of its operations. */
  private async halt(): Promise<void> {
    if (this.removed) return;
    if ((await this.deps.driver.state(this.deps.id)) === 'missing') {
      this.setState(BoxState.GONE);
      return;
    }
    this.setState(BoxState.STOPPING);
    await this.deps.driver.stop(this.deps.id);
    this.link?.close();
    this.link = undefined;
    this.setState(BoxState.STOPPED);
  }

  /**
   * The helper's tunnel closed: the box is stopped if its container is, and
   * else waits for its helper to dial in again.
   */
  private async detached(link: HelperLink): Promise<void> {
    if (this.link !== link) return;
    this.link = undefined;
    if (this.removed || this.current !== BoxState.STARTED) return;
    const state = await this.deps.driver
      .state(this.deps.id)
      .catch(() => 'running' as const);
    if (this.link !== undefined || this.current !== BoxState.STARTED) return;
    if (state === 'missing') {
      this.setState(BoxState.GONE);
    } else if (state === 'stopped') {
      this.setState(BoxState.STOPPED);
    }
  }

  private setState(state: BoxState): void {
    if (this.current === state) return;
    this.current = state;
    this.deps.onState(state);
  }
}
