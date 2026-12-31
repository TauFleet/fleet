import type {MessageInitShape} from '@bufbuild/protobuf';
import type {MountSchema} from '@sleepymug/fleet-protocol/gateway';

/** What ends a mount the box only reads. */
const READ_ONLY = ':ro';

/**
 * The mounts in `lines`, on each that is not empty `volume:/path`, or
 * `volume:/path:ro`, as `fleet box create --mount` takes one.
 */
export function mountsIn(
  lines: string,
): Array<MessageInitShape<typeof MountSchema>> {
  return lines
    .split('\n')
    .map(line => line.trim())
    .filter(line => line !== '')
    .map(line => {
      const readOnly = line.endsWith(READ_ONLY);
      const mount = readOnly ? line.slice(0, -READ_ONLY.length) : line;
      const at = mount.indexOf(':');
      if (at < 1) throw new Error(`${line} is not volume:/path`);
      return {volume: mount.slice(0, at), path: mount.slice(at + 1), readOnly};
    });
}
