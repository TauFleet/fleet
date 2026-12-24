/**
 * The box's files, as `Box` serves them: what is at a path, and its
 * version, where a path leads, watches, what a folder holds, a file read
 * and written as a stream of its bytes, folders made, and things removed
 * and moved; and trees, a folder's contents or a file, as tar archives, in
 * and out (fleet-protocol's pack). Every path is absolute; a failure is
 * reported by its errno (../errors.ts), and a write whose version is not the
 * file's as aborted, the code of a conflict.
 * @module @sleepymug/fleet-box/helper/box/files
 */

import {randomUUID} from 'node:crypto';
import {
  createReadStream,
  createWriteStream,
  watch as watchPath,
  type BigIntStats,
  type FSWatcher,
} from 'node:fs';
import {
  chmod,
  link,
  lstat,
  mkdir,
  readdir,
  readlink,
  realpath,
  rename,
  rm,
  rmdir,
  stat,
} from 'node:fs/promises';
import {basename, dirname, isAbsolute, join, posix} from 'node:path';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {create, type MessageInitShape} from '@bufbuild/protobuf';
import {Code, ConnectError} from '@connectrpc/connect';
import {timestampFromDate} from '@bufbuild/protobuf/wkt';
import {
  type FileInfo,
  FileInfoSchema,
  FileType,
  type GetRequest,
  type ListDirRequest,
  type MakeDirRequest,
  type PutRequest,
  type ReadFileRequest,
  type RemoveRequest,
  type RenameRequest,
  type ResolveRequest,
  type StatRequest,
  type WatchRequest,
  type WatchResponse,
  WatchResponseSchema,
  type WriteFileRequest,
  type WriteFileResponseSchema,
  type WriteFileStart,
} from '@sleepymug/fleet-protocol/box';
import {
  packTree,
  pathEntry,
  unpackTree,
  writeTar,
} from '@sleepymug/fleet-protocol/pack';
import {invalid, systemError} from '../errors.ts';

/**
 * What is at a path, and its version: a symlink itself unless `follow` says;
 * nothing for a path to nothing.
 */
export async function statOf({
  path,
  follow,
}: StatRequest): Promise<{info?: FileInfo}> {
  const at = absolute(path);
  try {
    const found = follow
      ? await stat(at, {bigint: true})
      : await lstat(at, {bigint: true});
    return {info: await infoOf(at, found)};
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw systemError(error, `stat ${at}`);
  }
}

/**
 * Where a path leads, every symlink in it followed; for a path to nothing, its
 * nearest folder that is there, followed, and the rest after it.
 */
export async function resolvePath({
  path,
}: ResolveRequest): Promise<{path: string}> {
  const at = absolute(path);
  try {
    return {path: await resolved(at)};
  } catch (error) {
    throw systemError(error, `resolve ${at}`);
  }
}

/**
 * Watch a file or a folder until the call ends: ready first, then a change
 * each time what is at the path, or what the folder holds, may have
 * changed. A file is watched through its folder, so that one replaced, as
 * a write replaces it, is still watched.
 */
export async function* watch(
  {path}: WatchRequest,
  signal: AbortSignal,
): AsyncGenerator<WatchResponse> {
  const at = absolute(path);
  const changes = new Changes();
  let watcher: FSWatcher;
  try {
    const info = await stat(at);
    watcher = startWatcher(at, info.isDirectory(), signal, changes);
  } catch (error) {
    throw systemError(error, `watch ${at}`);
  }
  const ended = aborted(signal);
  try {
    yield create(WatchResponseSchema, {event: {case: 'ready', value: {}}});
    while (!signal.aborted) {
      if (changes.isEmpty()) {
        await Promise.race([changes.pushed(), ended]);
        continue;
      }
      const {error} = changes.take();
      if (error !== undefined) throw systemError(error, `watch ${at}`);
      yield create(WatchResponseSchema, {event: {case: 'changed', value: {}}});
    }
  } finally {
    watcher.close();
  }
}

/** Something a watcher told of: a change, or, with `error`, its failure. */
interface Change {
  readonly error?: Error;
}

/** What a watcher told of, in order, until it is said. */
class Changes {
  private readonly waiting: Change[] = [];
  private wake: (() => void) | undefined;

  push(change: Change): void {
    this.waiting.push(change);
    this.wake?.();
    this.wake = undefined;
  }

  isEmpty(): boolean {
    return this.waiting.length === 0;
  }

  /** Settles once something is pushed. */
  pushed(): Promise<void> {
    return new Promise(resolve => {
      this.wake = resolve;
    });
  }

  /** The next, of those there are; changes that came together are one. */
  take(): Change {
    const next = this.waiting.shift() ?? {};
    while (!this.isEmpty() && this.waiting[0]?.error === undefined) {
      this.waiting.shift();
    }
    return next;
  }
}

/**
 * Watch what is at `at`, `isFolder` or not, until `signal`, pushing what
 * happens to `changes`.
 */
function startWatcher(
  at: string,
  isFolder: boolean,
  signal: AbortSignal,
  changes: Changes,
): FSWatcher {
  const root = isFolder ? at : dirname(at);
  const name = basename(at);
  const watcher = watchPath(root, {signal}, (_event, changed) => {
    if (isFolder || changed === null || changed === name) changes.push({});
  });
  watcher.on('error', error => {
    if (!signal.aborted) changes.push({error});
  });
  return watcher;
}

/** Settles once `signal` aborts. */
function aborted(signal: AbortSignal): Promise<void> {
  return new Promise(resolve => {
    const onAbort = (): void => {
      resolve();
    };
    signal.addEventListener('abort', onAbort, {once: true});
  });
}

/**
 * What a folder holds, by name in order, each symlink as itself; what goes as
 * it is listed is left out.
 */
export async function listDir({path}: ListDirRequest): Promise<{
  entries: Array<{name: string; info: FileInfo}>;
}> {
  const at = absolute(path);
  try {
    const names = await readdir(at);
    names.sort();
    const folder = at === '/' ? '' : at;
    const entries = await Promise.all(
      names.map(async name => {
        const child = `${folder}/${name}`;
        const info = await lstat(child, {bigint: true}).then(
          found => infoOf(child, found),
          () => undefined,
        );
        return info === undefined ? undefined : {name, info};
      }),
    );
    return {entries: entries.filter(entry => entry !== undefined)};
  } catch (error) {
    throw systemError(error, `list ${at}`);
  }
}

/**
 * A file's bytes as they are read, from `offset`, `length` of them or to its
 * end.
 */
export async function* readFile({
  path,
  offset,
  length,
}: ReadFileRequest): AsyncGenerator<{chunk: Uint8Array}> {
  const at = absolute(path);
  const start = Number(offset);
  const end = length === undefined ? undefined : start + Number(length) - 1;
  if (end !== undefined && end < start) return;
  let stream: Readable;
  try {
    const info = await stat(at);
    if (info.isDirectory()) {
      throw Object.assign(new Error('it is a folder'), {code: 'EISDIR'});
    }
    stream = createReadStream(at, {start, end});
  } catch (error) {
    throw systemError(error, `read ${at}`);
  }
  try {
    for await (const chunk of stream) {
      yield {chunk: chunk as Buffer};
    }
  } catch (error) {
    throw systemError(error, `read ${at}`);
  }
}

/** A file as written: its size, and its version. */
type Written = MessageInitShape<typeof WriteFileResponseSchema>;

/**
 * Write a file from the requests' bytes. One replaced is written beside it
 * first and then put in its place, whole or not at all, through the
 * symlinks that lead to it, keeping its permission bits unless the write
 * gives others; one made exclusively is put in place only if nothing is
 * there. A version to wait on is checked as the file is put in place, one
 * write to a file at a time.
 */
export async function writeFile(
  requests: AsyncIterable<WriteFileRequest>,
): Promise<Written> {
  const iterator = requests[Symbol.asyncIterator]();
  const first = await iterator.next();
  if (first.done === true || first.value.request.case !== 'start') {
    throw invalid('a write starts with which file');
  }
  const start = first.value.request.value;
  const chunks = chunksOf(iterator, 'a write starts once');
  let at = absolute(start.path);
  let staged: string | undefined;
  try {
    if (start.parents) await mkdir(dirname(at), {recursive: true});
    at = await resolved(at);
    if (start.append) return await append(at, chunks, start);
    staged = join(dirname(at), `.${basename(at)}.${randomUUID()}.fleet`);
    await pipeline(
      Readable.from(chunks),
      createWriteStream(staged, {flags: 'wx', mode: 0o600}),
    );
    return await putInPlace(staged, at, start);
  } catch (error) {
    throw systemError(error, `write ${at}`);
  } finally {
    if (staged !== undefined) await rm(staged, {force: true});
  }
}

/** The chunks the requests after the first carry; `refusal` of any other. */
async function* chunksOf(
  requests: AsyncIterator<WriteFileRequest | PutRequest>,
  refusal: string,
): AsyncGenerator<Uint8Array> {
  for (
    let next = await requests.next();
    next.done !== true;
    next = await requests.next()
  ) {
    const {request} = next.value;
    if (request.case !== 'chunk') throw invalid(refusal);
    yield request.value;
  }
}

/** Write `chunks` at the end of the file at `at`, made if it is missing. */
function append(
  at: string,
  chunks: AsyncIterable<Uint8Array>,
  {mode, exclusive, ifVersion}: WriteFileStart,
): Promise<Written> {
  return locked(at, async () => {
    await checkVersion(at, ifVersion);
    const flags = exclusive ? 'ax' : 'a';
    const file = createWriteStream(at, {flags, mode: mode ?? 0o644});
    await pipeline(Readable.from(chunks), file);
    return written(at);
  });
}

/** Put the file written whole at `staged` in place at `at`. */
function putInPlace(
  staged: string,
  at: string,
  {mode, exclusive, ifVersion}: WriteFileStart,
): Promise<Written> {
  return locked(at, async () => {
    const existing = await checkVersion(at, ifVersion);
    await chmod(staged, mode ?? modeOf(existing));
    if (exclusive) {
      await link(staged, at);
      // Its staged name goes before its version is taken, since the unlink
      // changes the file's ctime.
      await rm(staged);
    } else {
      await rename(staged, at);
    }
    return written(at);
  });
}

/** The permission bits a file keeps as it is replaced, or a new one has. */
function modeOf(existing: BigIntStats | undefined): number {
  return existing?.isFile() === true ? Number(existing.mode) & 0o7777 : 0o644;
}

/** What is at `at`, which must be at `version`, if one is given. */
async function checkVersion(
  at: string,
  version: string | undefined,
): Promise<BigIntStats | undefined> {
  const existing = await lstat(at, {bigint: true}).catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return undefined;
      throw error;
    },
  );
  if (
    version !== undefined &&
    (existing === undefined || versionOf(existing) !== version)
  ) {
    const why = existing === undefined ? 'nothing is there' : 'it changed';
    throw new ConnectError(
      `${at} is not at version ${version}: ${why}`,
      Code.Aborted,
    );
  }
  return existing;
}

async function written(at: string): Promise<Written> {
  const info = await stat(at, {bigint: true});
  return {size: info.size, version: versionOf(info)};
}

/** The writes to each file, one after another. */
const writing = new Map<string, Promise<unknown>>();

async function locked<T>(at: string, op: () => Promise<T>): Promise<T> {
  const run = (writing.get(at) ?? Promise.resolve()).then(op, op);
  const tail = run.catch(() => {});
  writing.set(at, tail);
  try {
    return await run;
  } finally {
    if (writing.get(at) === tail) writing.delete(at);
  }
}

/**
 * Make a folder; with `parents`, the folders it is in too, and no failure if
 * it is there.
 */
export async function makeDir({
  path,
  parents,
}: MakeDirRequest): Promise<object> {
  const at = absolute(path);
  try {
    await mkdir(at, {recursive: parents});
    return {};
  } catch (error) {
    throw systemError(error, `make ${at}`);
  }
}

/**
 * Remove what is at a path, a folder with what it holds only if `recursive`,
 * saying whether anything was there; never the box's root.
 */
export async function remove({
  path,
  recursive,
}: RemoveRequest): Promise<{removed: boolean}> {
  const at = absolute(path);
  if (at === '/') throw invalid("the box's root is not removed");
  try {
    const info = await lstat(at).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return undefined;
      throw error;
    });
    if (info === undefined) return {removed: false};
    if (info.isDirectory() && !recursive) {
      await rmdir(at);
    } else {
      await rm(at, {recursive, force: true});
    }
    return {removed: true};
  } catch (error) {
    throw systemError(error, `remove ${at}`);
  }
}

/** Move what is at one path to another, in place of what is there. */
export async function move({from, to}: RenameRequest): Promise<object> {
  const [source, target] = [absolute(from), absolute(to)];
  try {
    await rename(source, target);
    return {};
  } catch (error) {
    throw systemError(error, `move ${source} to ${target}`);
  }
}

/**
 * Unpack the archive the requests carry into the folder the first names, by
 * the image's tar.
 */
export async function put(
  requests: AsyncIterable<PutRequest>,
): Promise<object> {
  const iterator = requests[Symbol.asyncIterator]();
  const first = await iterator.next();
  if (first.done === true || first.value.request.case !== 'path') {
    throw invalid('a put starts with the folder it unpacks into');
  }
  const at = absolute(first.value.request.value);
  const chunks = chunksOf(iterator, 'a put names its folder once');
  try {
    await unpackTree(chunks, at, {what: `the archive put in ${at}`});
    return {};
  } catch (error) {
    throw systemError(error, `put into ${at}`);
  }
}

/**
 * A folder's contents, or a file or a symlink under its own name, as an
 * archive.
 */
export async function* get({
  path,
}: GetRequest): AsyncGenerator<{chunk: Uint8Array}> {
  const at = absolute(path);
  let archive: AsyncIterable<Uint8Array>;
  try {
    const info = await lstat(at);
    if (info.isDirectory()) {
      archive = packTree(at);
    } else {
      const entry = await pathEntry(at, basename(at));
      if (entry === undefined) {
        throw invalid(`${at} is neither a file, a folder nor a symlink`);
      }
      archive = writeTar([entry]);
    }
  } catch (error) {
    throw systemError(error, `get ${at}`);
  }
  try {
    for await (const chunk of archive) {
      yield {chunk};
    }
  } catch (error) {
    throw systemError(error, `get ${at}`);
  }
}

async function infoOf(path: string, info: BigIntStats): Promise<FileInfo> {
  const type = typeOf(info);
  return create(FileInfoSchema, {
    type,
    size: info.size,
    mode: Number(info.mode) & 0o7777,
    modified: timestampFromDate(info.mtime),
    target: type === FileType.SYMLINK ? await readlink(path) : '',
    version: versionOf(info),
  });
}

function typeOf(info: BigIntStats): FileType {
  if (info.isFile()) return FileType.FILE;
  if (info.isDirectory()) return FileType.DIRECTORY;
  if (info.isSymbolicLink()) return FileType.SYMLINK;
  return FileType.OTHER;
}

/**
 * What is at a path, as a token that changes whenever it does: which file it
 * is, its size, and when it and its inode last changed.
 */
function versionOf(info: BigIntStats): string {
  return `${info.dev}:${info.ino}:${info.size}:${info.mtimeNs}:${info.ctimeNs}`;
}

/**
 * `at` with every symlink in it followed, `..` after a symlink taken from
 * where the symlink leads; for a path to nothing, its nearest folder that is
 * there, so followed, and the rest after it, which may not climb with `..`.
 */
async function resolved(at: string): Promise<string> {
  try {
    return await realpath(at);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  const missing = [posix.basename(at)];
  for (let ancestor = posix.dirname(at); ; ancestor = posix.dirname(ancestor)) {
    try {
      const real = await realpath(ancestor);
      if (missing.includes('..')) {
        throw Object.assign(
          new Error(`${at} climbs out of a folder that is not there`),
          {code: 'ENOENT'},
        );
      }
      return posix.join(real, ...missing);
    } catch (error) {
      if (
        (error as NodeJS.ErrnoException).code !== 'ENOENT' ||
        ancestor === '/' ||
        missing.includes('..')
      ) {
        throw error;
      }
      missing.unshift(posix.basename(ancestor));
    }
  }
}

function absolute(path: string): string {
  if (!isAbsolute(path)) {
    const named = path === '' ? 'an empty path' : path;
    throw invalid(`${named} is not an absolute path in the box`);
  }
  return path;
}
