/**
 * The gateway's own classes of caps, as a spec declares them in protobuf.
 * @module @sleepymug/fleet-gateway/own/caps
 */

import {create} from '@bufbuild/protobuf';
import {type CapClass, CapClassSchema} from '@sleepymug/fleet-protocol/gateway';
import type {CapClassSpec} from '../caps/caps.ts';

/** `classes`, as a spec's `caps` says them. */
export function capClasses(classes: readonly CapClassSpec[]): CapClass[] {
  return classes.map(({name, description, defaults}) =>
    create(CapClassSchema, {
      name,
      description,
      kind:
        defaults === undefined
          ? {case: 'parameterized', value: {}}
          : {case: 'singular', value: {...defaults}},
    }),
  );
}
