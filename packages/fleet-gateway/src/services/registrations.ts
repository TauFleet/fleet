/**
 * The services registered now: each a spec, the user its server is, or none,
 * and the tunnel the server opened naming it, for as long as the tunnel
 * lasts. A public service's name is the gateway's, one server a name; a
 * private one's is its user's, one server a name of each user's, so that
 * each user serves a `tau` of its own, and no user's, the gateway's own, one
 * server a name too. A name resolves for a user, or no user, as a client or
 * as it makes a box, to its own private service, else the public one; a
 * box's calls go to the one it was made with alone.
 * @module @sleepymug/fleet-gateway/services/registrations
 */

import type {AcceptedTunnel, Upstream} from '@sleepymug/fleet-protocol/net';
import {nameTaken} from '../failure.ts';
import type {Spec} from './specs.ts';

/** A service registered. */
export interface Registration {
  readonly spec: Spec;
  /**
   * The user its server is, by its id; none for no user's, a private one of
   * which is the gateway's own. A private service's calls are its user's
   * alone.
   */
  readonly owner?: string;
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
      owner: string | undefined,
      registration: Registration | undefined,
    ) => void = () => {},
  ) {}

  /**
   * Register `spec`, served by user `owner`, or by no user, without one, for
   * as long as `tunnel` lasts.
   */
  register(
    spec: Spec,
    owner: string | undefined,
    tunnel: AcceptedTunnel,
  ): Registration {
    const key = keyOf(spec, owner);
    if (this.live.has(key)) throw nameTaken(spec.name);
    const registration: Registration = {
      spec,
      ...(owner === undefined ? {} : {owner}),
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

  /**
   * Whether a server of `spec`, as user `owner`, or as no user, would take a
   * name taken.
   */
  taken(spec: Spec, owner: string | undefined): boolean {
    return this.live.has(keyOf(spec, owner));
  }

  /**
   * Service `name` for user `owner`, or for no user: its own private one,
   * else the public.
   */
  resolve(name: string, owner: string | undefined): Registration | undefined {
    return this.findPrivate(name, owner) ?? this.findPublic(name);
  }

  /** The public service `name`, that one alone. */
  findPublic(name: string): Registration | undefined {
    return this.live.get(keyOf({name, public: true}, undefined));
  }

  /**
   * The private service `name` of user `owner`, or of no user, the gateway's
   * own, that one alone.
   */
  findPrivate(
    name: string,
    owner: string | undefined,
  ): Registration | undefined {
    return this.live.get(keyOf({name, public: false}, owner));
  }

  /**
   * The services user `owner`, or no user, reaches, its own and the public, by
   * name.
   */
  list(owner: string | undefined): Registration[] {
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

/**
 * A registration's key: a public name; a private one with its user's, or the
 * gateway's own, no user's, apart from every user's.
 */
function keyOf(
  {name, public: isPublic}: Pick<Spec, 'name' | 'public'>,
  owner: string | undefined,
): string {
  if (isPublic) return `public\n${name}`;
  return owner === undefined
    ? `gateway\n${name}`
    : `private\n${owner}\n${name}`;
}
