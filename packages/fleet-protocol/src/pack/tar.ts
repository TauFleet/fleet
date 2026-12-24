/**
 * Tar archives, as fleet writes and reads them: POSIX.1-2001's pax format,
 * as far as fleet uses it. Regular files, directories and symlinks, a pax
 * extended header (`x`) for a name, a target or a size that does not fit
 * the ustar header, and the two zero blocks at the end, with nothing but
 * zeros after them. Written and read in one pass, so a large file is never
 * held whole. The reader takes GNU tar's archives too, its long names
 * among them, as far as they keep to these entries, so `tar -c` of a
 * folder reads as fleet's own.
 * @module @sleepymug/fleet-protocol/pack/tar
 */

/** What an entry is. */
export type EntryType = 'file' | 'dir' | 'symlink';

/** An entry's header. */
export interface TarHeader {
  /** Relative, `/`-separated, a directory's without its trailing `/`. */
  readonly name: string;
  readonly type: EntryType;
  /** The permission bits, `mode & 0o777`. */
  readonly mode: number;
  /** A file's size in bytes; 0 for anything else. */
  readonly size: number;
  /** A symlink's target. */
  readonly target?: string;
}

/**
 * An entry to write: a file's bytes are read as it is written, and must be
 * `size` of them.
 */
export interface WriteEntry extends TarHeader {
  readonly body?: () => AsyncIterable<Uint8Array>;
}

/**
 * An entry read: a file's bytes are read once, before the next entry; those
 * left unread are skipped.
 */
export interface TarEntry extends TarHeader {
  readonly body: AsyncIterable<Uint8Array>;
}

/**
 * An archive that is not one fleet reads, as opposed to one that could not be
 * read.
 */
export class ArchiveError extends Error {}

const BLOCK = 512;
/** The largest size the ustar header holds: 11 octal digits. */
const MAX_SIZE = 0o77777777777;
const ZEROS = Buffer.alloc(BLOCK * 2);
const TYPES: Readonly<Record<string, EntryType>> = {
  0: 'file',
  '\0': 'file',
  5: 'dir',
  2: 'symlink',
};
const FLAGS: Readonly<Record<EntryType, string>> = {
  file: '0',
  dir: '5',
  symlink: '2',
};
/** What each other type flag is, for a reader's refusal. */
const OTHERS: Readonly<Record<string, string>> = {
  1: 'a hard link',
  3: 'a character device',
  4: 'a block device',
  6: 'a FIFO',
  7: 'a contiguous file',
};
const utf8 = new TextDecoder('utf-8', {fatal: true});

/** The archive of `entries`, in their order, ended. */
export async function* writeTar(
  entries: AsyncIterable<WriteEntry> | Iterable<WriteEntry>,
): AsyncGenerator<Uint8Array> {
  for await (const entry of entries) {
    yield* headerOf(entry);
    if (entry.type !== 'file') continue;
    let written = 0;
    for await (const chunk of entry.body?.() ?? []) {
      written += chunk.length;
      if (written > entry.size) {
        throw new Error(`${entry.name}: grew while it was written`);
      }
      yield chunk;
    }
    if (written !== entry.size) {
      throw new Error(`${entry.name}: shrank while it was written`);
    }
    if (written % BLOCK !== 0) yield Buffer.alloc(BLOCK - (written % BLOCK));
  }
  yield ZEROS;
}

/**
 * The entries of an archive, checked as they are read: each a regular
 * file, a directory or a symlink, with a relative name and no `.` or `..`
 * in it, and the archive ended by two zero blocks, and nothing but zeros
 * after; a pax global header is passed over.
 * @throws ArchiveError, naming `what`, for an archive that is not one.
 */
export async function* readTar(
  bytes: AsyncIterable<Uint8Array>,
  what = 'the archive',
): AsyncGenerator<TarEntry> {
  yield* new Archive(bytes, what).entries();
}

/** A header read: its block, its type flag, and the size it says. */
interface Head {
  readonly block: Buffer;
  readonly flag: string;
  readonly size: number;
}

/** What a header, and those before it that say more of its entry, say. */
interface Described {
  /** As the archive has it, which a refusal names. */
  readonly name: string;
  readonly type: EntryType;
  readonly size: number;
  readonly target: string;
}

/** An archive, read an entry at a time, refused if it is not one. */
class Archive {
  private readonly input: Input;
  /** The pax extended header's records, for the entry after it. */
  private extended: Map<string, string> | undefined;
  /** GNU tar's long name and long link target, for the entry after them. */
  private gnu: {name?: string; target?: string} = {};

  constructor(
    bytes: AsyncIterable<Uint8Array>,
    private readonly what: string,
  ) {
    this.input = new Input(bytes);
  }

  /** The entries, each with its bytes to read before the next. */
  async *entries(): AsyncGenerator<TarEntry> {
    for (
      let head = await this.head();
      head !== undefined;
      head = await this.head()
    ) {
      if (isExtension(head.flag)) {
        await this.extend(head);
        continue;
      }
      const described = this.describe(head);
      const {size} = described;
      const name = withoutDot(described.name);
      if (name === '' || name === '.') {
        // The folder packed itself.
        await this.input.exactly(size + padding(size));
        continue;
      }
      const header = this.headerOf(described, name, head.block);
      const body = this.input.take(size, () => {
        throw this.refusal(`${described.name}: the archive ends in its bytes`);
      });
      yield {...header, body};
      await body.skip();
      await this.input.exactly(padding(size));
    }
  }

  /** The next header; undefined at the archive's end. */
  private async head(): Promise<Head | undefined> {
    const block = await this.input.exactly(BLOCK);
    if (block === undefined) {
      throw this.refusal(
        'it ends without the two zero blocks that end an archive',
      );
    }
    if (isZero(block)) {
      await this.end();
      return undefined;
    }
    const problem = headerProblem(block);
    if (problem !== undefined) throw this.refusal(problem);
    const flag = String.fromCharCode(block[156] as number);
    const size = octal(block, 124, 12);
    if (size === undefined) {
      throw this.refusal("a header's size is not a number");
    }
    return {block, flag, size};
  }

  /** Check what follows the first zero block: another, and zeros alone. */
  private async end(): Promise<void> {
    const second = await this.input.exactly(BLOCK);
    if (second === undefined || !isZero(second)) {
      throw this.refusal('a zero block is not followed by another');
    }
    if (this.extended !== undefined) {
      throw this.refusal('it ends after a pax extended header');
    }
    if (!(await this.input.onlyZeros())) {
      throw this.refusal('there are bytes other than zeros after its end');
    }
  }

  /** Read a header that says more of the entry after it, and keep what. */
  private async extend({flag, size}: Head): Promise<void> {
    switch (flag) {
      case 'L':
        this.gnu.name = await this.gnuName(size);
        break;
      case 'K':
        this.gnu.target = await this.gnuName(size);
        break;
      case 'x':
        this.extended = await this.paxHeader(size);
        break;
      default:
        // A pax global header, passed over.
        await this.extension(size, 'a pax header');
    }
  }

  /** GNU tar's long name, or link target, NUL-ended. */
  private async gnuName(size: number): Promise<string> {
    const data = await this.extension(size, 'a GNU long name');
    const name = text(data, 0, size);
    if (name === undefined) {
      throw this.refusal('a GNU long name is not UTF-8');
    }
    return name;
  }

  private async paxHeader(size: number): Promise<Map<string, string>> {
    const data = await this.extension(size, 'a pax header');
    if (this.extended !== undefined) {
      throw this.refusal('a pax extended header follows another');
    }
    const records = paxRecords(data);
    if (records === undefined) {
      throw this.refusal('a pax extended header is malformed');
    }
    return records;
  }

  /** The `size` bytes of `what`, a header that says more of an entry. */
  private async extension(size: number, what: string): Promise<Buffer> {
    const data = await this.input.exactly(size);
    if (data === undefined) throw this.refusal(`it ends in ${what}`);
    await this.input.exactly(padding(size));
    return data;
  }

  /**
   * What `head` says of its entry, but for what the headers before it say in
   * its place, which are then done with.
   */
  private describe({block, flag, size}: Head): Described {
    const {extended, gnu} = this;
    this.extended = undefined;
    this.gnu = {};
    // The ustar fields only where no pax record takes their place, since a
    // writer may cut them anywhere.
    const name = extended?.get('path') ?? gnu.name ?? ustarName(block);
    if (name === undefined) throw this.refusal('a name is not UTF-8');
    const target =
      extended?.get('linkpath') ?? gnu.target ?? text(block, 157, 100);
    if (target === undefined) {
      throw this.refusal(`${name}: its symlink's target is not UTF-8`);
    }
    const paxSize = extended?.get('size');
    const wholeSize = paxSize === undefined ? size : decimal(paxSize);
    if (wholeSize === undefined) {
      throw this.refusal(
        `${name}: its pax size is not a number, or is too large`,
      );
    }
    const type = TYPES[flag];
    if (type === undefined) {
      const other = OTHERS[flag] ?? `of type ${JSON.stringify(flag)}`;
      throw this.refusal(`${name}: is ${other}, which fleet does not read`);
    }
    return {name, type, size: wholeSize, target};
  }

  /** The entry's header as it is read, checked, `name` its name in it. */
  private headerOf(
    described: Described,
    name: string,
    block: Buffer,
  ): TarHeader {
    const {type, size, target} = described;
    const problem = entryProblem({...described, name});
    if (problem !== undefined) {
      throw this.refusal(`${described.name}: ${problem}`);
    }
    const mode = octal(block, 100, 8);
    if (mode === undefined) {
      throw this.refusal(`${described.name}: its mode is not a number`);
    }
    const header = {
      name: name.replace(/\/$/u, ''),
      type,
      mode: mode & 0o777,
      size,
    };
    return type === 'symlink' ? {...header, target} : header;
  }

  private refusal(problem: string): ArchiveError {
    return new ArchiveError(`${this.what} is not one fleet reads: ${problem}`);
  }
}

/**
 * The ustar header, and a pax one before it when the name, the target or the
 * size does not fit.
 */
function* headerOf(entry: WriteEntry): Generator<Uint8Array> {
  const name = entry.type === 'dir' ? `${entry.name}/` : entry.name;
  const target = entry.target ?? '';
  const size = entry.type === 'file' ? entry.size : 0;
  const records: Array<[string, string]> = [];
  if (Buffer.byteLength(name) > 100) records.push(['path', name]);
  if (Buffer.byteLength(target) > 100) records.push(['linkpath', target]);
  if (size > MAX_SIZE) records.push(['size', String(size)]);
  if (records.length > 0) {
    const data = Buffer.concat(
      records.map(([key, value]) => paxRecord(key, value)),
    );
    yield block({
      name: 'PaxHeader',
      flag: 'x',
      mode: 0o644,
      size: data.length,
      target: '',
    });
    yield data;
    if (data.length % BLOCK !== 0) {
      yield Buffer.alloc(BLOCK - (data.length % BLOCK));
    }
  }
  yield block({
    name,
    flag: FLAGS[entry.type],
    mode: entry.mode & 0o777,
    size: Math.min(size, MAX_SIZE),
    target,
  });
}

/**
 * A ustar header block; a name or a target too long for its field is cut, a pax
 * header having it whole.
 */
function block(fields: {
  name: string;
  flag: string;
  mode: number;
  size: number;
  target: string;
}): Buffer {
  const head = Buffer.alloc(BLOCK);
  fit(head, fields.name, 0, 100);
  head.write(octalField(fields.mode, 8), 100, 'ascii');
  head.write(octalField(0, 8), 108, 'ascii');
  head.write(octalField(0, 8), 116, 'ascii');
  head.write(octalField(fields.size, 12), 124, 'ascii');
  head.write(octalField(0, 12), 136, 'ascii');
  head.write(' '.repeat(8), 148, 'ascii');
  head.write(fields.flag, 156, 'ascii');
  fit(head, fields.target, 157, 100);
  head.write('ustar\u000000', 257, 'ascii');
  head.write(octalField(0, 8), 329, 'ascii');
  head.write(octalField(0, 8), 337, 'ascii');
  head.write(`${octalField(checksum(head), 7)} `, 148, 'ascii');
  return head;
}

/** Write as much of `value` as fits in the field, never part of a character. */
function fit(
  head: Buffer,
  value: string,
  offset: number,
  length: number,
): void {
  let bytes = Buffer.from(value);
  if (bytes.length > length) {
    let end = length;
    // Back off continuation bytes, so that the cut falls between characters.
    while (end > 0 && ((bytes[end] as number) & 0xc0) === 0x80) {
      end--;
    }
    bytes = bytes.subarray(0, end);
  }
  bytes.copy(head, offset);
}

/** `value` in octal, zero-padded, ended by a NUL, in a field of `length`. */
function octalField(value: number, length: number): string {
  return `${value.toString(8).padStart(length - 1, '0')}\0`;
}

function checksum(head: Uint8Array): number {
  return head.reduce((sum, byte) => sum + byte, 0);
}

/** A pax record, `<length> <key>=<value>\n`, its length counting itself. */
function paxRecord(key: string, value: string): Buffer {
  const rest = Buffer.byteLength(` ${key}=${value}\n`);
  let length = rest + 1;
  while (String(length).length + rest !== length) {
    length = String(length).length + rest;
  }
  return Buffer.from(`${length} ${key}=${value}\n`);
}

/**
 * The number that `digits` are in decimal; undefined for what is not one, or is
 * past what a number holds exactly.
 */
function decimal(digits: string): number | undefined {
  const value = Number(digits);
  const isExact = /^[0-9]+$/u.test(digits) && Number.isSafeInteger(value);
  return isExact ? value : undefined;
}

/** The records of a pax extended header, or undefined when it is malformed. */
function paxRecords(data: Buffer): Map<string, string> | undefined {
  const records = new Map<string, string>();
  let at = 0;
  while (at < data.length) {
    const space = data.indexOf(0x20, at);
    if (space < 0) return undefined;
    const length = decimal(data.subarray(at, space).toString('latin1'));
    if (
      length === undefined ||
      length <= space - at + 1 ||
      at + length > data.length ||
      data[at + length - 1] !== 0x0a
    ) {
      return undefined;
    }
    let record: string;
    try {
      record = utf8.decode(data.subarray(space + 1, at + length - 1));
    } catch {
      return undefined;
    }
    const equals = record.indexOf('=');
    if (equals <= 0) return undefined;
    records.set(record.slice(0, equals), record.slice(equals + 1));
    at += length;
  }
  return records;
}

/** GNU tar's own magic, whose header has no ustar prefix field. */
function isGnu(head: Buffer): boolean {
  return head.toString('latin1', 257, 265) === 'ustar  \0';
}

/** Why a header is not one this reader takes: its checksum, or its format. */
function headerProblem(head: Buffer): string | undefined {
  const stored = octal(head, 148, 8);
  const blank = Buffer.from(head);
  blank.write(' '.repeat(8), 148, 'ascii');
  if (stored === undefined || stored !== checksum(blank)) {
    return "a header's checksum does not match it";
  }
  const ustar =
    head.toString('latin1', 257, 263) === 'ustar\0' &&
    head.toString('latin1', 263, 265) === '00';
  if (!ustar && !isGnu(head)) {
    return "a header is of neither the ustar format, which pax extends, nor GNU tar's";
  }
  return undefined;
}

/** Whether a header of type `flag` says more of the entry after it. */
function isExtension(flag: string): boolean {
  return flag === 'L' || flag === 'K' || flag === 'x' || flag === 'g';
}

function isZero(bytes: Uint8Array): boolean {
  return bytes.every(byte => byte === 0);
}

/** The name in a header's ustar fields, or undefined when it is not UTF-8. */
function ustarName(head: Buffer): string | undefined {
  const name = text(head, 0, 100);
  const prefix = text(head, 345, 155);
  if (name === undefined || prefix === undefined) return undefined;
  return prefix === '' || isGnu(head) ? name : `${prefix}/${name}`;
}

/**
 * `name` without a leading `./`: `tar -c` names the folder it packs `./`, and
 * what is in it `./<name>`.
 */
function withoutDot(name: string): string {
  return name.replace(/^(?:\.\/)+/u, '');
}

/** A NUL- or space-ended octal field, or undefined when it is not one. */
function octal(
  head: Buffer,
  offset: number,
  length: number,
): number | undefined {
  const field = head
    .toString('latin1', offset, offset + length)
    .replace(/[\0 ]+$/u, '')
    .replace(/^ +/u, '');
  if (field === '') return 0;
  return /^[0-7]+$/u.test(field) ? Number.parseInt(field, 8) : undefined;
}

/** A NUL-ended text field, or undefined when it is not UTF-8. */
function text(
  head: Buffer,
  offset: number,
  length: number,
): string | undefined {
  const field = head.subarray(offset, offset + length);
  const end = field.indexOf(0);
  try {
    return utf8.decode(end < 0 ? field : field.subarray(0, end));
  } catch {
    return undefined;
  }
}

/** Why an entry is not one this reader takes: its name, its size or target. */
function entryProblem(entry: Described): string | undefined {
  const {name, type, size, target} = entry;
  const nameProblem = entryNameProblem(name, type);
  if (nameProblem !== undefined) return nameProblem;
  if (type === 'dir' && size !== 0) return 'a directory has a size';
  if (type === 'symlink' && size !== 0) return 'a symlink has a size';
  if (type === 'symlink' && target === '') return 'a symlink has no target';
  return undefined;
}

/**
 * Why a name is not an entry's: relative, with no empty, `.` or `..` component,
 * and no NUL.
 */
function entryNameProblem(name: string, type: EntryType): string | undefined {
  const trimmed = type === 'dir' ? name.replace(/\/$/u, '') : name;
  if (trimmed.startsWith('/')) return 'a name is relative';
  if (trimmed.includes('\0')) return 'a name holds no NUL';
  if (
    trimmed
      .split('/')
      .some(part => part === '' || part === '.' || part === '..')
  ) {
    return 'a name has no empty, `.` or `..` component';
  }
  return undefined;
}

function padding(size: number): number {
  return (BLOCK - (size % BLOCK)) % BLOCK;
}

/** Bytes, read in one pass, as many at a time as asked. */
class Input {
  private readonly iterator: AsyncIterator<Uint8Array>;
  private buffered: Buffer = Buffer.alloc(0);
  private ended = false;

  constructor(bytes: AsyncIterable<Uint8Array>) {
    this.iterator = bytes[Symbol.asyncIterator]();
  }

  /** The next `count` bytes, or undefined when fewer are left. */
  async exactly(count: number): Promise<Buffer | undefined> {
    while (this.buffered.length < count) {
      if (!(await this.fill())) return undefined;
    }
    const taken = this.buffered.subarray(0, count);
    this.buffered = this.buffered.subarray(count);
    return taken;
  }

  /** Whether every byte left, if any, is zero, reading them all. */
  async onlyZeros(): Promise<boolean> {
    for (;;) {
      if (!isZero(this.buffered)) return false;
      this.buffered = Buffer.alloc(0);
      if (!(await this.fill())) return true;
    }
  }

  /**
   * The next `count` bytes as they come, readable once; `short` throws when
   * fewer are left.
   */
  take(
    count: number,
    short: () => never,
  ): AsyncIterable<Uint8Array> & {skip(): Promise<void>} {
    let left = count;
    const next = async (): Promise<Buffer | undefined> => {
      if (left === 0) return undefined;
      if (this.buffered.length === 0 && !(await this.fill())) short();
      const chunk = this.buffered.subarray(
        0,
        Math.min(left, this.buffered.length),
      );
      this.buffered = this.buffered.subarray(chunk.length);
      left -= chunk.length;
      return chunk;
    };
    let read = false;
    return {
      async *[Symbol.asyncIterator]() {
        if (read) throw new Error("an entry's bytes are read once");
        read = true;
        for (
          let chunk = await next();
          chunk !== undefined;
          chunk = await next()
        ) {
          yield chunk;
        }
      },
      async skip() {
        while ((await next()) !== undefined) {
          // Each chunk is read and dropped.
        }
      },
    };
  }

  private async fill(): Promise<boolean> {
    if (this.ended) return false;
    const {done, value} = await this.iterator.next();
    if (done === true) {
      this.ended = true;
      return false;
    }
    this.buffered =
      this.buffered.length === 0
        ? Buffer.from(value)
        : Buffer.concat([this.buffered, value]);
    return true;
  }
}
