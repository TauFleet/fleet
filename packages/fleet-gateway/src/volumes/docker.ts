/**
 * Volumes as Docker's (./driver.ts), through the Docker CLI: each named by its
 * id, labelled `fleet.volume`, its creator's labels as `fleet.label.<key>`.
 * @module @sleepymug/fleet-gateway/volumes/docker
 */

import {type DockerCli, labelFlags} from '../boxes/docker-cli.ts';
import {messageOf} from '../util/error.ts';
import type {VolumeDriver, VolumeMount, VolumeSpec} from './driver.ts';

/** The label every volume carries. */
export const VOLUME_LABEL = 'fleet.volume';

/** The volumes that are Docker's. */
export class DockerVolumes implements VolumeDriver {
  constructor(private readonly docker: DockerCli) {}

  async create({id, labels}: VolumeSpec): Promise<void> {
    await this.docker.run([
      'volume',
      'create',
      '--label',
      VOLUME_LABEL,
      ...labelFlags(labels),
      id,
    ]);
  }

  async remove(id: string): Promise<void> {
    // Forced, it lets be a volume that is not there. One that a container
    // mounts, running or not, it refuses all the same.
    await this.docker.run(['volume', 'rm', '--force', id]);
  }

  async exists(id: string): Promise<boolean> {
    try {
      await this.docker.run(['volume', 'inspect', id]);
      return true;
    } catch (error) {
      if (/no such volume/iu.test(messageOf(error))) return false;
      throw error;
    }
  }
}

/**
 * The value of `docker create`'s `--mount` that mounts a volume. Docker reads
 * it as a line of CSV, each field an option, the last of a name taken. So the
 * path, a caller's own, is quoted: a comma in it would begin another option,
 * and could turn the mount into one of the host's folders.
 *
 * Nothing of the image's is copied into the volume, which Docker does with an
 * empty one unless told not to.
 */
export function mountOption({volume, path, readOnly}: VolumeMount): string {
  const target = `"target=${path.replaceAll('"', '""')}"`;
  const options = [
    'type=volume',
    `source=${volume}`,
    target,
    'volume-nocopy=true',
  ];
  return [...options, `readonly=${readOnly}`].join(',');
}
