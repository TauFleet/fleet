/**
 * A service's classes of caps (../caps/classes.ts), to and from protobuf, as a
 * spec declares them on the wire.
 * @module @sleepymug/fleet-gateway/services/cap-classes
 */

import {create} from '@bufbuild/protobuf';
import {Code, ConnectError} from '@connectrpc/connect';
import {type CapClass, CapClassSchema} from '@sleepymug/fleet-protocol/gateway';
import type {CapClassSpec} from '../caps/classes.ts';

/** `classes`, as a spec's `caps` says them. */
export function capClassesOf(classes: readonly CapClassSpec[]): CapClass[] {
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

/** A class of a spec's `caps`; refused if it says no kind. */
export function specOfCapClass(capClass: CapClass): CapClassSpec {
  const {name, description, kind} = capClass;
  switch (kind.case) {
    case 'singular': {
      const {admin, user, box} = kind.value;
      return {name, description, defaults: {admin, user, box}};
    }
    case 'parameterized':
      return {name, description};
    default:
      throw new ConnectError(
        `fleet: the class of caps ${name} says neither singular nor parameterized`,
        Code.InvalidArgument,
      );
  }
}
