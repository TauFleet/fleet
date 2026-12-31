/**
 * Where a volume is: what makes and removes it, and says whether it is there.
 * It is the backend that runs the boxes, since their containers mount it, so a
 * box's driver has it (../boxes/driver.ts): Docker's volumes (./docker.ts), or
 * folders on this machine (./local.ts).
 * @module @sleepymug/fleet-gateway/volumes/driver
 */

/** What a driver makes a volume with. */
export interface VolumeSpec {
  /** The volume's id, which names it in the backend. */
  id: string;
  labels: Readonly<Record<string, string>>;
}

/** A volume in a box. */
export interface VolumeMount {
  /** The volume, by its id. */
  volume: string;
  /** Where it is in the box: an absolute path, normalized. */
  path: string;
  readOnly: boolean;
}

/** What keeps the volumes that boxes mount. */
export interface VolumeDriver {
  /** Make a volume, empty. */
  create(spec: VolumeSpec): Promise<void>;
  /**
   * Remove a volume, with what is in it; one that is not there is let be. The
   * gateway asks only once no box mounts it. A backend that knows of a
   * container that still does fails, and removes nothing.
   */
  remove(id: string): Promise<void>;
  /** Whether the volume is there. */
  exists(id: string): Promise<boolean>;
}
