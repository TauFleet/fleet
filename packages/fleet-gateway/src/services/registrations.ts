/**
 * The services registered now: each a spec, the user its server is, and the
 * tunnel the server opened naming it, for as long as the tunnel lasts. A
 * public service's name is the gateway's, one server a name; a private
 * one's is its user's, one server a name of each user's, so that each user
 * serves a `notes` of its own. A name resolves for a user, as a client or as
 * it makes a box, to its own private service, else the public one; a box's
 * calls go to the one it was made with alone. A user's arun backends are
 * those its names resolve to, and its TAU runner its own, else the public
 * one, of which there is one at a time, as of each user's.
 * @module @sleepymug/fleet-gateway/services/registrations
 */

import type {AcceptedTunnel, Upstream} from '@sleepymug/fleet-protocol/net';
import {nameTaken, runnerTaken} from '../failure.ts';
import type {Spec} from './specs.ts';

/** A service registered. */
export interface Registration {
  readonly spec: Spec;
  /**
   * The user its server is, by its id. A private service's calls are its
   * user's alone.
   */
  readonly owner: string;
  /** Where its calls go: its server, through its tunnel. */
  readonly upstream: Upstream;
}

/** The services registered now, one server a name, a private one a user's. */
export class Registrations {
  private readonly live = new Map<string, Registration>();

  /**
   * @param onChange - told each service registered, or gone, and whose.
   */
  constructor(
    private readonly onChange: (
      name: string,
      owner: string,
      registration: Registration | undefined,
    ) => void = () => {},
  ) {}

  /** Register `spec`, served by user `owner`, for as long as `tunnel` lasts. */
  register(spec: Spec, owner: string, tunnel: AcceptedTunnel): Registration {
    const key = keyOf(spec, owner);
    if (this.live.has(key)) throw nameTaken(spec.name);
    const runner = this.otherRunner(spec, owner);
    if (runner !== undefined) throw runnerTaken(runner.spec.name);
    const registration: Registration = {
      spec,
      owner,
      upstream: tunnel.upstream,
    };
    this.live.set(key, registration);
    this.onChange(spec.name, owner, registration);
    void tunnel.closed.then(() => {
      if (this.live.get(key) !== registration) return;
      this.live.delete(key);
      this.onChange(spec.name, owner, undefined);
    });
    return registration;
  }

  /** Whether a server of `spec`, as user `owner`, would take a name taken. */
  taken(spec: Spec, owner: string): boolean {
    return this.live.has(keyOf(spec, owner));
  }

  /**
   * The TAU runner by another name that a server of `spec`, a TAU runner, as
   * user `owner`, would be a second of: a public one, for a public one; else
   * the user's own.
   */
  private otherRunner(spec: Spec, owner: string): Registration | undefined {
    if (spec.kind !== 'tau-runner') return undefined;
    return [...this.live.values()].find(
      registration =>
        registration.spec.kind === 'tau-runner' &&
        registration.spec.name !== spec.name &&
        registration.spec.public === spec.public &&
        (spec.public || registration.owner === owner),
    );
  }

  /** Service `name` for user `owner`: its own private one, else the public. */
  resolve(name: string, owner: string): Registration | undefined {
    return this.findPrivate(name, owner) ?? this.findPublic(name);
  }

  /** The public service `name`, that one alone. */
  findPublic(name: string): Registration | undefined {
    return this.live.get(keyOf({name, public: true}, ''));
  }

  /** The private service `name` of user `owner`, that one alone. */
  findPrivate(name: string, owner: string): Registration | undefined {
    return this.live.get(keyOf({name, public: false}, owner));
  }

  /**
   * The arun backends user `owner` reaches, TAU runners among them, by name:
   * those its names resolve to.
   */
  backends(owner: string): Registration[] {
    const names = new Set(this.list(owner).map(({spec}) => spec.name));
    return [...names]
      .map(name => this.resolve(name, owner) as Registration)
      .filter(({spec}) => spec.kind !== 'plain');
  }

  /** The TAU runner user `owner` reaches: its own, else the public one. */
  runner(owner: string): Registration | undefined {
    const runners = this.backends(owner).filter(
      ({spec}) => spec.kind === 'tau-runner',
    );
    return (
      runners.find(({spec}) => !spec.public) ??
      runners.find(({spec}) => spec.public)
    );
  }

  /** The services user `owner` reaches, its own and the public, by name. */
  list(owner: string): Registration[] {
    return [...this.live.values()]
      .filter(({spec, owner: of}) => spec.public || of === owner)
      .sort((a, b) =>
        a.spec.name !== b.spec.name
          ? a.spec.name < b.spec.name
            ? -1
            : 1
          : a.spec.public
            ? 1
            : -1,
      );
  }
}

/** A registration's key: a public name; a private one with its user's. */
function keyOf(
  {name, public: isPublic}: Pick<Spec, 'name' | 'public'>,
  owner: string,
): string {
  return isPublic ? `public\n${name}` : `private\n${owner}\n${name}`;
}
