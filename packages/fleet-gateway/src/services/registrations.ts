/**
 * The services registered now. Each lasts as long as the tunnel its server
 * opened, which names its spec.
 *
 * One server has a name at a time. A public service's name is the gateway's; a
 * private one's is its user's, so each user may serve a `notes` of its own. A
 * user, its clients and its boxes alike, reaches by a name its own private
 * service, else the public one.
 * @module @sleepymug/fleet-gateway/services/registrations
 */

import type {AcceptedTunnel, Upstream} from '@sleepymug/fleet-protocol/net';
import {nameTaken, tokenRemoved} from '../failure.ts';
import {compareText} from '../util/order.ts';
import type {Spec} from './records.ts';

/** Who opened a server's tunnel. */
export interface Opener {
  /** The user, by its id. It alone reaches a private service. */
  readonly user: string;
  /** The hash of the token the server said. */
  readonly tokenHash: string;
}

/** A service that a server asks to register. */
export interface Offered {
  readonly spec: Spec;
  /**
   * The id its server gives it, which its caps are kept by; none for a server
   * that gives none.
   */
  readonly id?: string;
  readonly opener: Opener;
}

/** A service registered. */
export interface Registration extends Offered {
  /** Where its calls go: its server, through its tunnel. */
  readonly upstream: Upstream;
}

/** A registration, with the tunnel it lasts as long as. */
interface Live {
  readonly registration: Registration;
  readonly tunnel: AcceptedTunnel;
}

/** The services registered now, by their names. */
export class Registrations {
  private readonly live = new Map<string, Live>();
  /** Who is registering, by the name each has taken meanwhile. */
  private readonly registering = new Map<string, Opener>();

  /**
   * @param onChange - told each service registered, `live`, or gone.
   */
  constructor(
    private readonly onChange: (
      registration: Registration,
      live: boolean,
    ) => void = () => {},
  ) {}

  /**
   * Register a service. Its server has the name at once, so that another that
   * asks for it is refused. Then `prepare` runs; then `accept` takes the
   * tunnel, and the service is registered until the tunnel closes. If the
   * server's token is removed meanwhile ({@link closeOf}), it is refused and
   * its tunnel not taken.
   */
  async register(
    offered: Offered,
    prepare: () => Promise<void>,
    accept: () => AcceptedTunnel,
  ): Promise<void> {
    const {spec, opener} = offered;
    if (this.isTaken(spec, opener.user)) throw nameTaken(spec.name);
    const key = keyOf(spec, opener.user);
    this.registering.set(key, opener);
    try {
      await prepare();
      if (this.registering.get(key) !== opener) throw tokenRemoved();
      this.keep(key, offered, accept());
    } finally {
      if (this.registering.get(key) === opener) this.registering.delete(key);
    }
  }

  /** Keep a service registered by `key`, until `tunnel` closes. */
  private keep(key: string, offered: Offered, tunnel: AcceptedTunnel): void {
    const registration = {...offered, upstream: tunnel.upstream};
    const live: Live = {registration, tunnel};
    this.live.set(key, live);
    this.onChange(registration, true);
    void tunnel.closed.then(() => {
      if (this.live.get(key) !== live) return;
      this.live.delete(key);
      this.onChange(registration, false);
    });
  }

  /**
   * Close the tunnels that `user` opened, or those of them it opened with one
   * token, by its hash. A server that is registering is refused.
   */
  closeOf(user: string, tokenHash?: string): void {
    const isOf = (opener: Opener): boolean =>
      opener.user === user &&
      (tokenHash === undefined || opener.tokenHash === tokenHash);
    for (const [key, opener] of this.registering) {
      if (isOf(opener)) this.registering.delete(key);
    }
    for (const {registration, tunnel} of this.live.values()) {
      if (isOf(registration.opener)) tunnel.close();
    }
  }

  /**
   * Whether a server has the name of `spec`, or is registering by it; `user`
   * says whose name, for a private service.
   */
  isTaken(spec: Pick<Spec, 'name' | 'public'>, user: string): boolean {
    const key = keyOf(spec, user);
    return this.live.has(key) || this.registering.has(key);
  }

  /** The service `user` reaches by `name`; none if none is registered. */
  resolve(name: string, user: string): Registration | undefined {
    return this.findPrivate(name, user) ?? this.findPublic(name);
  }

  /** The service `name` that a server of `user`'s serves, private or public. */
  servedBy(name: string, user: string): Registration | undefined {
    const registration = this.resolve(name, user);
    return registration?.opener.user === user ? registration : undefined;
  }

  private findPublic(name: string): Registration | undefined {
    return this.live.get(keyOf({name, public: true}, ''))?.registration;
  }

  private findPrivate(name: string, user: string): Registration | undefined {
    return this.live.get(keyOf({name, public: false}, user))?.registration;
  }

  /** The services `user` reaches, one for each name, by name. */
  resolved(user: string): Registration[] {
    const reached = [...this.live.values()]
      .map(({registration}) => registration)
      .filter(({spec, opener}) => spec.public || opener.user === user);
    const names = new Set(reached.map(({spec}) => spec.name));
    const inOrder = [...names].sort(compareText);
    return inOrder.map(name => this.resolve(name, user) as Registration);
  }
}

/** A registration's key: a public name; a private one with its user's. */
function keyOf(
  {name, public: isPublic}: Pick<Spec, 'name' | 'public'>,
  user: string,
): string {
  return isPublic ? `public\n${name}` : `private\n${user}\n${name}`;
}
