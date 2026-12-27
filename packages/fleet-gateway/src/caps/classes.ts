/**
 * The classes of caps a service declares in its spec
 * (docs/fleet-gateway/caps.md). A **singular** class is one cap, and says whom
 * it is granted by default. A **parameterized** one is a class of instances,
 * which the service's server creates.
 * @module @sleepymug/fleet-gateway/caps/classes
 */

import {Code, ConnectError} from '@connectrpc/connect';
import {CAP_CLASS} from '@sleepymug/fleet-protocol/wire';

/** Whom a singular cap is granted as it is made. */
export interface CapDefaults {
  /** The gateway's admin, as it is made the admin. */
  readonly admin: boolean;
  /** Any other user, as it is added. */
  readonly user: boolean;
  /** A box, as it is made, if its maker holds it. */
  readonly box: boolean;
}

/** A class of caps, as a spec declares it. */
export interface CapClassSpec {
  /** Its name in its service. */
  readonly name: string;
  /** What holding it lets its holder do, in a sentence. */
  readonly description: string;
  /** Whom it is granted by default; none for a parameterized class. */
  readonly defaults?: CapDefaults;
}

/** Whether a class is one cap, not a class of instances. */
export function isSingular(capClass: CapClassSpec): boolean {
  return capClass.defaults !== undefined;
}

/** Whether `classes` has one of `capClass`'s name and kind. */
export function declares(
  classes: readonly CapClassSpec[],
  capClass: CapClassSpec,
): boolean {
  const same = classes.find(({name}) => name === capClass.name);
  return same !== undefined && isSingular(same) === isSingular(capClass);
}

/** Refuse a spec's classes that break what a class is. */
export function checkClasses(classes: readonly CapClassSpec[]): void {
  const seen = new Set<string>();
  for (const {name} of classes) {
    if (!CAP_CLASS.test(name)) {
      throw new ConnectError(
        `fleet: ${JSON.stringify(name)} is no class of caps' name: lowercase letters, digits, ., _ and -, a letter first`,
        Code.InvalidArgument,
      );
    }
    if (seen.has(name)) {
      throw new ConnectError(
        `fleet: the class of caps ${name} is declared twice`,
        Code.InvalidArgument,
      );
    }
    seen.add(name);
  }
}
