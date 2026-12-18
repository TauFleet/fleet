/**
 * What a box is granted as it is made (docs/fleet-gateway/caps.md): the
 * capabilities its maker names, each of which the maker must hold; or,
 * naming none, what the services it is made with bring, of what its maker
 * holds; and, either way, each service it is made with. A box therefore
 * never holds what its maker does not. Each service granted by its name is
 * pinned to the one it resolves to for the maker now, its owner's own or the
 * public one, which the box's calls go to alone.
 * @module @sleepymug/fleet-gateway/caps/grants
 */

import {Code, ConnectError} from '@connectrpc/connect';
import type {BoxGrant} from '../boxes/registry.ts';
import {noService} from '../failure.ts';
import type {Access} from './access.ts';
import {checkCap, covers} from './caps.ts';

/** What a box is asked to be made with. */
export interface Asked {
  /** The capabilities named; none for what its services bring. */
  readonly grants: readonly string[];
  /** Its services, by name, the gateway's own among them. */
  readonly services: readonly string[];
}

/**
 * What a box `asked` is made with is granted, as `maker` makes it;
 * `brought` says what one of the gateway's own services brings, which
 * defaults ask, and nothing for another.
 */
export function grantsOf(
  asked: Asked,
  maker: Access,
  brought: (service: string) => readonly string[] | undefined,
): BoxGrant[] {
  const caps = new Set<string>();
  const brings = asked.services.map(service => ({
    service,
    own: brought(service),
  }));
  if (asked.grants.length > 0) {
    for (const cap of asked.grants) {
      checkCap(cap);
      if (!maker.holds(cap)) {
        throw new ConnectError(
          `fleet: ${maker.by.box ?? maker.by.id} cannot grant ${cap}, which it does not hold`,
          Code.PermissionDenied,
        );
      }
      caps.add(cap);
    }
  } else {
    for (const cap of brings.flatMap(({own}) => own ?? [])) {
      for (const held of attenuated(cap, maker)) {
        caps.add(held);
      }
    }
  }
  for (const {service, own} of brings) {
    if (own === undefined) caps.add(`service:${service}`);
  }
  return [...caps].map(cap => {
    if (!cap.startsWith('service:') || cap === 'service:*') return {cap};
    const name = cap.slice('service:'.length);
    const registration = maker.service(name);
    if (registration === undefined) {
      throw noService(`no service ${name} is registered`);
    }
    return {cap, public: registration.spec.public};
  });
}

/**
 * Of `cap`, what `maker` holds: all of it, or, of a kind's every object, the
 * objects it holds.
 */
function attenuated(cap: string, maker: Access): string[] {
  if (maker.holds(cap)) return [cap];
  return maker.held.filter(held => covers(cap, held));
}
