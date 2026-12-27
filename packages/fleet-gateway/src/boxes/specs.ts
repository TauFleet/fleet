/**
 * The specs of the services a box calls, which say what the box has of them:
 * their environment, as it is made, and their clients, as it starts.
 * @module @sleepymug/fleet-gateway/boxes/specs
 */

import type {Space} from '../caps/spaces.ts';
import type {Records} from '../db/records.ts';
import type {Spec} from '../services/records.ts';

/**
 * The specs of the services `calls`, in their order: each service's own as it
 * registered last, and the gateway's own among `own`.
 */
export async function specsOf(
  records: Records,
  calls: readonly Space[],
  own: readonly Spec[],
): Promise<Spec[]> {
  const specs: Spec[] = [];
  for (const {service, spec: digest} of calls) {
    const spec =
      digest === undefined
        ? own.find(({name}) => name === service)
        : await records.specs.get(digest);
    if (spec !== undefined) specs.push(spec);
  }
  return specs;
}
