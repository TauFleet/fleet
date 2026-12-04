/**
 * The images the gateway admitted, one JSON file each in its home's
 * `images/`, by name: what each name was given, the image as the box
 * backend knew it then, and what the compatibility check found and asked.
 * @module @sleepymug/fleet-gateway/images/registry
 */

import {
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import {join} from 'node:path';

/**
 * An image's name: lowercase letters, digits and hyphens, a letter first.
 */
export const IMAGE_NAME: RegExp = /^[a-z][a-z0-9-]*$/u;

/** An image, as the gateway admitted it. */
export interface ImageRecord {
  name: string;
  /** The image, as the backend names it. */
  ref: string;
  /** The image itself, as the backend knew it then, which boxes run. */
  id: string;
  /** Its Node, by its absolute path, which runs the helper. */
  node: string;
  /** That Node's version. */
  nodeVersion: string;
  description: string;
  /** When it was admitted, as an ISO date. */
  admittedAt: string;
  /**
   * What the compatibility check asked as it admitted it; an image admitted
   * against other requirements is checked again.
   */
  asked: string;
}

/** The records of the images admitted, a JSON file each. */
export class ImageRegistry {
  /** @param dir - the folder of the records, made when the first is written. */
  constructor(private readonly dir: string) {}

  async list(): Promise<ImageRecord[]> {
    let names: string[];
    try {
      names = await readdir(this.dir);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    }
    const records = await Promise.all(
      names
        .filter(file => file.endsWith('.json'))
        .map(file => file.slice(0, -'.json'.length))
        .filter(name => IMAGE_NAME.test(name))
        .map(name => this.get(name)),
    );
    return records.filter(
      (record): record is ImageRecord => record !== undefined,
    );
  }

  /** The image admitted by `name`; none if none is. */
  async get(name: string): Promise<ImageRecord | undefined> {
    try {
      return JSON.parse(await readFile(this.file(name), 'utf8')) as ImageRecord;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw error;
    }
  }

  /** Write a record whole, or not at all. */
  async put(record: ImageRecord): Promise<void> {
    await mkdir(this.dir, {recursive: true, mode: 0o700});
    const file = this.file(record.name);
    await writeFile(`${file}.new`, `${JSON.stringify(record, null, 2)}\n`, {
      mode: 0o600,
    });
    await rename(`${file}.new`, file);
  }

  async delete(name: string): Promise<void> {
    await rm(this.file(name), {force: true});
  }

  private file(name: string): string {
    if (!IMAGE_NAME.test(name)) throw new Error(`fleet: no image ${name}`);
    return join(this.dir, `${name}.json`);
  }
}
