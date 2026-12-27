/**
 * The gateway's own services, `tau` (./tau.ts) and `fleet` (./fleet.ts)
 * (docs/fleet-gateway/fleet.md): which no server serves, each spec the
 * gateway's, staged as the gateway starts, as any service's is, with its
 * package, as installed beside the gateway, staged for the boxes' platform,
 * as the helper is, its client: tau's, and the fleet SDK's; and its classes
 * of caps, declared as long as the gateway runs. A box holding either's
 * `call` has the package, its commands and its part of the README, as one
 * holding any service's whose package is its client.
 * @module @sleepymug/fleet-gateway/own
 */

import type {StageServiceRequest} from '@sleepymug/fleet-protocol/gateway';
import {stagePackage} from '@sleepymug/fleet-protocol/pack';
import {FLEET_SERVICE} from '@sleepymug/fleet-protocol/wire';
import {FLEET_TAU_SERVICE as TAU_SERVICE} from '@sleepymug/tau/fleet';
import type {BoxDriver} from '../boxes/driver.ts';
import type {Declaration} from '../caps/spaces.ts';
import type {Spec} from '../services/records.ts';
import type {Specs} from '../services/specs.ts';
import type {Store} from '../store/store.ts';
import {FLEET_CAPS, FLEET_PACKAGE, fleetServiceRequest} from './fleet.ts';
import {TAU_CAPS, TAU_PACKAGE, tauServiceRequest} from './tau.ts';

/** Each of the gateway's own services: its package, and its spec with it. */
const OWN: ReadonlyMap<
  string,
  {readonly dir: string; readonly request: (pkg: string) => StageServiceRequest}
> = new Map([
  [TAU_SERVICE, {dir: TAU_PACKAGE, request: tauServiceRequest}],
  [FLEET_SERVICE, {dir: FLEET_PACKAGE, request: fleetServiceRequest}],
]);

/** The gateway's own services, as they declare their caps. */
export const OWN_DECLARATIONS: readonly Declaration[] = [
  {service: FLEET_SERVICE, classes: FLEET_CAPS},
  {service: TAU_SERVICE, classes: TAU_CAPS},
];

/** Whether `name` is one of the gateway's own services, which none serves. */
export function isOwn(name: string): boolean {
  return OWN.has(name);
}

/** What the gateway's own services are staged with. */
export interface OwnServicesDeps {
  specs: Specs;
  store: Store;
  /** The boxes' driver, which says the platform they run on. */
  driver: Pick<BoxDriver, 'platform'>;
}

/** The gateway's own services' specs, each staged once, as first needed. */
export class OwnServices {
  private readonly staged = new Map<string, Promise<Spec>>();

  constructor(private readonly deps: OwnServicesDeps) {}

  /** The spec of the gateway's own service `name`, staged. */
  private spec(name: string): Promise<Spec> {
    const own = OWN.get(name);
    if (own === undefined) {
      throw new Error(`fleet: ${name} is no service of the gateway's own`);
    }
    let staged = this.staged.get(name);
    if (staged === undefined) {
      staged = (async () => {
        const {arch} = await this.deps.driver.platform();
        const pkg = await this.deps.store.make(dir =>
          stagePackage(own.dir, dir, arch),
        );
        return await this.deps.specs.stage(own.request(pkg));
      })().catch((error: unknown) => {
        this.staged.delete(name);
        throw error;
      });
      this.staged.set(name, staged);
    }
    return staged;
  }

  /** Every one of the gateway's own services' specs, staged. */
  async all(): Promise<Spec[]> {
    return await Promise.all([...OWN.keys()].map(name => this.spec(name)));
  }
}
