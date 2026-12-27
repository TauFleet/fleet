/**
 * @module @sleepymug/fleet-gateway/db/file
 */

import {open} from 'node:fs/promises';

/**
 * Make `file`, empty, its owner's alone, unless it is there. One that is there
 * is not opened: a process that opens and closes a database's file, beside
 * SQLite, drops the locks SQLite holds on it for the process.
 */
export async function createPrivate(file: string): Promise<void> {
  try {
    const created = await open(file, 'wx', 0o600);
    await created.close();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
  }
}
