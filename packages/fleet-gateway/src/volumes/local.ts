/**
 * Volumes as folders on this machine (./driver.ts), for local boxes
 * (../boxes/local.ts): each mounted as a link in the box's folder, at its
 * path there. Nothing keeps a box from writing to one it mounts to read alone.
 * @module @sleepymug/fleet-gateway/volumes/local
 */

import {existsSync} from 'node:fs';
import {mkdir, rm, symlink} from 'node:fs/promises';
import {dirname, join} from 'node:path';
import {compareText} from '../util/order.ts';
import type {VolumeDriver, VolumeMount, VolumeSpec} from './driver.ts';

/** The volumes that are folders on this machine. */
export class LocalVolumes implements VolumeDriver {
  /** @param dir - the folder the volumes' folders are in. */
  constructor(private readonly dir: string) {}

  /** The folder of volume `id`. */
  folder(id: string): string {
    return join(this.dir, id);
  }

  async create({id}: VolumeSpec): Promise<void> {
    await mkdir(this.folder(id), {recursive: true});
  }

  async remove(id: string): Promise<void> {
    await rm(this.folder(id), {recursive: true, force: true});
  }

  async exists(id: string): Promise<boolean> {
    return existsSync(this.folder(id));
  }

  /** Link volumes into a box whose folder is `root`. */
  async mount(root: string, mounts: readonly VolumeMount[]): Promise<void> {
    // One in another's folder comes after it.
    const ordered = [...mounts].sort((a, b) => compareText(a.path, b.path));
    for (const {volume, path} of ordered) {
      const at = join(root, path);
      await mkdir(dirname(at), {recursive: true});
      await symlink(this.folder(volume), at);
    }
  }
}
