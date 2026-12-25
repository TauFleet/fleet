/**
 * Trees of files as tar archives (./tar.ts): a folder's entries to write,
 * with files, symlinks and folders of one's own beside them, so that one
 * archive can be put together from several places; and a folder packed, and
 * an archive unpacked into a folder, by the system's tar, which keeps what
 * the folder holds unless the archive replaces it. Unpacking never writes
 * outside the folder through an entry's name or a symlink the archive makes;
 * through one the folder already has, it does what the tar does, which is
 * left unsaid: one who cares unpacks into a folder of their own.
 * @module @sleepymug/fleet-protocol/pack/tree
 */

import {spawn, type ChildProcess} from 'node:child_process';
import {createReadStream} from 'node:fs';
import {lstat, mkdir, readdir, readlink} from 'node:fs/promises';
import {join, posix} from 'node:path';
import type {Writable} from 'node:stream';
import type {WriteEntry} from './tar.ts';

/**
 * The entries of the tree at `dir`, under `at` (`''` for the archive's root):
 * folders before what they hold, in order of name; what is neither a file, a
 * folder nor a symlink is left out.
 */
export async function* treeEntries(
  dir: string,
  at = '',
): AsyncGenerator<WriteEntry> {
  const names = await readdir(dir);
  names.sort();
  for (const name of names) {
    const path = join(dir, name);
    const entry = await pathEntry(
      path,
      at === '' ? name : posix.join(at, name),
    );
    if (entry === undefined) continue;
    yield entry;
    if (entry.type === 'dir') yield* treeEntries(path, entry.name);
  }
}

/**
 * The entry of what is at `path`, symlinks not followed, as `at`; undefined for
 * what is neither a file, a folder nor a symlink.
 */
export async function pathEntry(
  path: string,
  at: string,
): Promise<WriteEntry | undefined> {
  const info = await lstat(path);
  const mode = info.mode & 0o777;
  if (info.isSymbolicLink()) {
    return {
      name: at,
      type: 'symlink',
      mode,
      size: 0,
      target: await readlink(path),
    };
  }
  if (info.isDirectory()) return {name: at, type: 'dir', mode, size: 0};
  if (info.isFile()) {
    return {
      name: at,
      type: 'file',
      mode,
      size: info.size,
      body: () => createReadStream(path),
    };
  }
  return undefined;
}

/** A file of the archive's own, `bytes` at `at`. */
export function bytesEntry(
  at: string,
  bytes: string | Uint8Array,
  mode = 0o644,
): WriteEntry {
  const data = typeof bytes === 'string' ? Buffer.from(bytes) : bytes;
  return {
    name: at,
    type: 'file',
    mode,
    size: data.length,
    body: async function* () {
      yield data;
    },
  };
}

/** A symlink of the archive's own, at `at`, to `target`. */
export function linkEntry(at: string, target: string): WriteEntry {
  return {name: at, type: 'symlink', mode: 0o777, size: 0, target};
}

/** A folder of the archive's own, at `at`. */
export function dirEntry(at: string, mode = 0o755): WriteEntry {
  return {name: at, type: 'dir', mode, size: 0};
}

/** The tree at `dir` as an archive, as the system's tar packs it. */
export async function* packTree(dir: string): AsyncGenerator<Uint8Array> {
  const tar = runTar(['-c', '-f', '-', '-C', dir, '.'], `packing ${dir}`);
  let done = false;
  try {
    yield* tar.child.stdout as AsyncIterable<Uint8Array>;
    await tar.ended;
    done = true;
  } finally {
    // A reader that stops early stops the tar too.
    if (!done) {
      tar.child.kill();
      await tar.ended.catch(() => {});
    }
  }
}

/** How an archive is unpacked. */
export interface UnpackOptions {
  /** What the archive is, as a refusal names it. */
  what?: string;
  /**
   * @deprecated Ignored: what unpacking does through the symlinks the folder
   *     already has is the system's tar's, and left unsaid.
   */
  followLinks?: boolean;
}

/**
 * Unpack an archive into `dir`, made if it is missing, by the system's tar:
 * each entry in place of what is at its path, and what is there and not in
 * the archive kept. A file or a folder has its mode as the archive says, a
 * folder's set once everything in it is written, and no entry its owner,
 * as GNU's, BSD's and busybox's tar alike take `-x -o -p`.
 * @throws when the tar fails, as for an archive cut short, or a symlink the
 *     archive makes and then writes through, saying what it said.
 */
export async function unpackTree(
  bytes: AsyncIterable<Uint8Array>,
  dir: string,
  options: UnpackOptions = {},
): Promise<void> {
  await mkdir(dir, {recursive: true});
  const tar = runTar(
    ['-x', '-o', '-p', '-f', '-', '-C', dir],
    `unpacking ${options.what ?? 'an archive'} into ${dir}`,
  );
  const stdin = tar.child.stdin as Writable;
  // The tar ends at the archive's end, before the padding that may follow it,
  // which is read and dropped.
  let open = true;
  // Listened to once for the whole archive, not at each write that waits.
  let goOn = (): void => {};
  const closed = (): void => {
    open = false;
    goOn();
  };
  stdin.on('error', closed);
  stdin.once('close', closed);
  stdin.on('drain', () => {
    goOn();
  });
  try {
    for await (const chunk of bytes) {
      if (open && !stdin.write(chunk)) {
        await new Promise<void>(resolve => {
          goOn = resolve;
        });
      }
    }
  } catch (error) {
    tar.child.kill();
    await tar.ended.catch(() => {});
    throw error;
  }
  stdin.end();
  await tar.ended;
}

/** The system's tar, given `args`, and what it ends with. */
function runTar(
  args: readonly string[],
  doing: string,
): {child: ChildProcess; ended: Promise<void>} {
  // macOS's tar packs a file's metadata as files of their own without it.
  const child = spawn('tar', args, {
    stdio: ['pipe', 'pipe', 'pipe'],
    env: {...process.env, COPYFILE_DISABLE: '1'},
  });
  let said = '';
  child.stderr?.setEncoding('utf8');
  child.stderr?.on('data', (text: string) => {
    said = (said + text).slice(-4096);
  });
  const ended = new Promise<void>((resolve, reject) => {
    child.once('error', error => {
      reject(
        new Error(`fleet: ${doing} needs tar on the PATH: ${error.message}`, {
          cause: error,
        }),
      );
    });
    child.once('close', (code, signal) => {
      if (code === 0) {
        resolve();
        return;
      }
      const how =
        signal === null ? `exited with ${code}` : `ended by ${signal}`;
      const reason = said.trim();
      const detail = reason === '' ? '' : `: ${reason}`;
      reject(new Error(`fleet: ${doing}, tar ${how}${detail}`));
    });
  });
  // It may fail while what waits for it still reads or writes: heard by then.
  ended.catch(() => {});
  return {child, ended};
}
