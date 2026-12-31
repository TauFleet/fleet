/**
 * The volumes a box is made with, as `fleet box create --mount` takes them.
 * @module @sleepymug/fleet/cli/mounts
 */

import {UsageError} from './command.ts';

/** A volume in a box, as the gateway's API takes it. */
export interface AskedMount {
  readonly volume: string;
  readonly path: string;
  readonly readOnly: boolean;
}

/** What ends a mount the box only reads. */
const READ_ONLY = ':ro';

/** Mounts, each `<volume>:<path>`, or `<volume>:<path>:ro`. */
export function mountsOf(given: readonly string[] = []): AskedMount[] {
  return given.map(mountOf);
}

function mountOf(given: string): AskedMount {
  const readOnly = given.endsWith(READ_ONLY);
  const mount = readOnly ? given.slice(0, -READ_ONLY.length) : given;
  // A path may have a colon of its own, and a volume's id or name has none.
  const at = mount.indexOf(':');
  const path = mount.slice(at + 1);
  if (at <= 0 || path === '') {
    throw new UsageError(`a mount is <volume>:<path>[:ro], not ${given}`);
  }
  return {volume: mount.slice(0, at), path, readOnly};
}
