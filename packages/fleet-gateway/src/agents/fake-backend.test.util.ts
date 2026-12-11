import {randomUUID} from 'node:crypto';
import {mkdtemp} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {Code, ConnectError} from '@connectrpc/connect';
import type {Agent, ListedRun, Outcome, Status, Trace} from '@sleepymug/arun';
import {placesUnder} from '@sleepymug/arun/backend';
import {removeAll} from '@sleepymug/arun/transfer';
import {packResult, unpackCall} from '@sleepymug/arun/wire-tar';
import {describeTau, type Tau, unpackTau} from '@sleepymug/tau/format';
import type {TauBackend} from '@sleepymug/tau/rpc';
import {
  type AdmittedTau,
  admitTau,
  type PlacedTau,
  type Rendered,
} from '@sleepymug/tau/runner';
import {messageOf} from '../util/error.ts';

/**
 * A backend for the tests, an arun backend or a TAU runner, served through a
 * test's gateway, built on tau's runner helpers, as tau's own tests have it:
 * the TAUs registered with it are its agents, and a call may bring a TAU of its
 * own; each run's agent runs as it is submitted, and the run has ended once the
 * agent has and the gate is open; its result is collected again each time it
 * is asked for, so that what the agent left since shows. Its traces are its
 * own, {@link FAKE_TRACE}.
 */
export const FAKE_TRACE = 'fleet-fake-backend';

/** What runs each TAU of the fake backend's: the agent. */
export type FakeAgent = (
  placed: PlacedTau,
  rendered: Rendered,
) => Promise<Outcome>;

interface Kept {
  readonly agent: string;
  readonly placed: PlacedTau;
  readonly rendered: Rendered;
  readonly work: string;
  /** How the agent ended, once it did, and the gate was open. */
  outcome?: Outcome;
}

export class FakeBackend implements TauBackend {
  /**
   * What started each run submitted, as it came, and whether its call brought
   * its TAU.
   */
  readonly submitted: Array<{
    readonly agent: string;
    readonly project?: string;
    readonly brought: boolean;
  }> = [];
  readonly released: string[] = [];
  /**
   * What a run's end waits for, besides its agent, as a run submitted takes it.
   */
  gate: Promise<void> = Promise.resolve();
  private readonly registered = new Map<string, Tau>();
  private readonly kept = new Map<string, Kept>();

  /**
   * Its agent; and where it keeps what it keeps, by default the system's
   * temporary directory.
   */
  constructor(
    private readonly agent: FakeAgent,
    private readonly root: string = os.tmpdir(),
  ) {}

  /** In the order of their names. */
  async agents(): Promise<readonly Agent[]> {
    return [...this.registered.keys()]
      .sort()
      .map(name => describeTau(this.tauNamed(name), name));
  }

  async describe(name: string): Promise<Agent> {
    return describeTau(this.tauNamed(name), name);
  }

  async submit(
    call: AsyncIterable<Uint8Array>,
    start: {readonly agent: string; readonly project?: string},
  ): Promise<string> {
    this.submitted.push({...start, brought: false});
    const tau = this.tauNamed(start.agent);
    return this.start(start.agent, call, async () => tau);
  }

  async submitTau(
    tau: AsyncIterable<Uint8Array>,
    call: AsyncIterable<Uint8Array>,
    start: {readonly agent: string; readonly project?: string},
  ): Promise<string> {
    this.submitted.push({...start, brought: true});
    return this.start(start.agent, call, work =>
      unpackTau(tau, path.join(work, 'tau')),
    );
  }

  async register(name: string, tau: AsyncIterable<Uint8Array>): Promise<void> {
    const work = await mkdtemp(path.join(this.root, 'tau-fake-registry-'));
    try {
      this.registered.set(name, await unpackTau(tau, path.join(work, 'tau')));
    } catch (error) {
      await removeAll(work);
      throw refused(error);
    }
  }

  async unregister(name: string): Promise<void> {
    this.tauNamed(name);
    this.registered.delete(name);
  }

  async status(id: string): Promise<Status> {
    return statusOf(this.runOf(id));
  }

  async result(id: string): ReturnType<TauBackend['result']> {
    const {placed, outcome} = this.runOf(id);
    if (outcome === undefined) {
      throw new ConnectError(
        `${id} has no result yet`,
        Code.FailedPrecondition,
      );
    }
    const {report, sources} = placed.collect(outcome);
    return {result: 1, archive: packResult(report, sources)};
  }

  async trace(id: string): Promise<Trace> {
    const {rendered, outcome} = this.runOf(id);
    return {
      format: FAKE_TRACE,
      events: [
        {type: 'rendered', prompt: rendered.prompt},
        ...(outcome === undefined ? [] : [{type: 'ended', ...outcome}]),
      ],
    };
  }

  async release(id: string): Promise<void> {
    const kept = this.runOf(id);
    this.kept.delete(id);
    this.released.push(id);
    await removeAll(kept.work);
  }

  async runs(): Promise<readonly ListedRun[]> {
    return [...this.kept].map(([id, kept]) => ({
      id,
      agent: kept.agent,
      status: statusOf(kept),
    }));
  }

  /** Where a run's files are placed. */
  places(id: string): {readonly [name: string]: string} {
    return this.runOf(id).placed.places;
  }

  /**
   * Start a run of the agent `name`, the TAU `tauOf` gives once the run's
   * directory is made, for `call`.
   */
  private async start(
    name: string,
    call: AsyncIterable<Uint8Array>,
    tauOf: (work: string) => Promise<Tau>,
  ): Promise<string> {
    const work = await mkdtemp(path.join(this.root, 'tau-fake-backend-'));
    let placed: PlacedTau;
    try {
      const tau = await tauOf(work);
      let admitted: AdmittedTau | undefined;
      let places: {readonly [name: string]: string} = {};
      await unpackCall(call, {
        place(envelope) {
          admitted = admitTau(tau, envelope, name);
          places = placesUnder(path.join(work, 'files'), admitted.envelope);
          return places;
        },
      });
      placed = (admitted as AdmittedTau).place(places);
    } catch (error) {
      await removeAll(work);
      throw refused(error);
    }
    const rendered = placed.render();
    const id = `session-${randomUUID()}`;
    const kept: Kept = {agent: name, placed, rendered, work};
    this.kept.set(id, kept);
    void Promise.all([this.agent(placed, rendered), this.gate]).then(
      ([outcome]) => {
        kept.outcome = outcome;
      },
    );
    return id;
  }

  private tauNamed(name: string): Tau {
    const tau = this.registered.get(name);
    if (tau === undefined) {
      throw new ConnectError(`no agent ${name}`, Code.NotFound);
    }
    return tau;
  }

  private runOf(id: string): Kept {
    const kept = this.kept.get(id);
    if (kept === undefined) {
      throw new ConnectError(`no run ${id}`, Code.NotFound);
    }
    return kept;
  }
}

/** `error` as the backend's refusal of what it was sent. */
function refused(error: unknown): ConnectError {
  return error instanceof ConnectError
    ? error
    : new ConnectError(messageOf(error), Code.InvalidArgument);
}

function statusOf({outcome}: Kept): Status {
  if (outcome === undefined) return {state: 'running'};
  const {ok, failure} = outcome;
  return failure === undefined
    ? {state: 'ended', result: 1, ok}
    : {state: 'ended', result: 1, ok, failure};
}
