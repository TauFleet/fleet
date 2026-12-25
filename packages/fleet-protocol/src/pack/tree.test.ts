import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readlink,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Readable} from 'node:stream';
import {test} from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';
import {promisify} from 'node:util';
import {digestOf} from './digest.ts';
import {ArchiveError, readTar, writeTar} from './tar.ts';
import {
  bytesEntry,
  linkEntry,
  packTree,
  treeEntries,
  unpackTree,
} from './tree.ts';

async function folder(t: {
  after: (fn: () => Promise<void>) => void;
}): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'fleet-pack-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  return dir;
}

/**
 * A tree with a file, an executable, a long name, a symlink and a folder of its
 * own mode.
 */
async function sample(dir: string): Promise<void> {
  await mkdir(join(dir, 'bin'), {recursive: true});
  await writeFile(join(dir, 'README.md'), 'hello\n');
  await writeFile(join(dir, 'bin', 'run'), '#!/bin/sh\necho run\n');
  await chmod(join(dir, 'bin', 'run'), 0o755);
  const deep = join(dir, 'a'.repeat(60), 'b'.repeat(60));
  await mkdir(deep, {recursive: true});
  await writeFile(join(deep, 'c'.repeat(80)), Buffer.alloc(70_000, 7));
  await symlink('../README.md', join(dir, 'bin', 'readme'));
  await mkdir(join(dir, 'private'));
  await writeFile(join(dir, 'private', 'key'), 'k');
  await chmod(join(dir, 'private'), 0o700);
}

test('a tree packed and unpacked is the same tree, its digest the same', async t => {
  const dir = await folder(t);
  await sample(join(dir, 'from'));
  await unpackTree(packTree(join(dir, 'from')), join(dir, 'to'));
  assert.equal(
    await digestOf(join(dir, 'to')),
    await digestOf(join(dir, 'from')),
  );
  assert.equal(
    await readlink(join(dir, 'to', 'bin', 'readme')),
    '../README.md',
  );
  assert.equal(
    (await lstat(join(dir, 'to', 'bin', 'run'))).mode & 0o777,
    0o755,
  );
  assert.equal((await lstat(join(dir, 'to', 'private'))).mode & 0o777, 0o700);
});

test('an archive is put together from several places, and unpacks over what a folder holds, keeping the rest', async t => {
  const dir = await folder(t);
  await sample(join(dir, 'pkg'));
  async function* composed() {
    yield* treeEntries(join(dir, 'pkg'), 'services/one');
    yield bytesEntry('README.md', '# the box\n');
    yield linkEntry('bin/run', '../services/one/bin/run');
  }
  await mkdir(join(dir, 'into'));
  await writeFile(join(dir, 'into', 'kept'), 'kept');
  await writeFile(join(dir, 'into', 'README.md'), 'old');
  await unpackTree(writeTar(composed()), join(dir, 'into'));
  assert.equal(await readFile(join(dir, 'into', 'kept'), 'utf8'), 'kept');
  assert.equal(
    await readFile(join(dir, 'into', 'README.md'), 'utf8'),
    '# the box\n',
  );
  assert.equal(
    await readFile(join(dir, 'into', 'bin', 'run'), 'utf8'),
    '#!/bin/sh\necho run\n',
  );
});

test('an archive far larger than its tar takes at once unpacks whole', async t => {
  const dir = await folder(t);
  const bytes = randomBytes(32 * 2 ** 20);
  await unpackTree(writeTar([bytesEntry('large', bytes)]), join(dir, 'once'));
  assert.ok(bytes.equals(await readFile(join(dir, 'once', 'large'))));
  // In the many chunks a tar packs it in, each of which may wait.
  await unpackTree(packTree(join(dir, 'once')), join(dir, 'into'));
  assert.ok(bytes.equals(await readFile(join(dir, 'into', 'large'))));
});

test('unpacking never writes through a symlink the archive makes', async t => {
  const dir = await folder(t);
  await mkdir(join(dir, 'outside'));
  const archive = () =>
    writeTar([
      linkEntry('escape', join(dir, 'outside')),
      bytesEntry('escape/file', 'x'),
    ]);
  await assert.rejects(unpackTree(archive(), join(dir, 'into')));
  await assert.rejects(readFile(join(dir, 'outside', 'file')));
});

test('an entry whose name leaves the folder, by `..` or an absolute one, is refused or kept in it, and an archive that ends short is refused', async t => {
  const dir = await folder(t);
  const entry = (name: string) =>
    writeTar([
      {
        name,
        type: 'file',
        mode: 0o644,
        size: 1,
        body: async function* () {
          yield Buffer.from('x');
        },
      },
    ]);
  // GNU tar refuses such a name; busybox's keeps it in the folder.
  await unpackTree(entry('../x'), join(dir, 'into')).catch(() => {});
  await assert.rejects(readFile(join(dir, 'x')));
  const absolute = join(dir, 'absolute');
  await unpackTree(entry(absolute), join(dir, 'into')).catch(() => {});
  await assert.rejects(readFile(absolute));

  const chunks: Uint8Array[] = [];
  for await (const chunk of writeTar([bytesEntry('a', 'abc')])) {
    chunks.push(chunk);
  }
  const short = Buffer.concat(chunks).subarray(0, 600);
  await assert.rejects(async () => {
    for await (const _ of readTar(Readable.from([short]))) {
      /* read */
    }
  }, ArchiveError);
  await assert.rejects(
    unpackTree(Readable.from([short]), join(dir, 'short')),
    /tar exited/u,
  );
});

test("GNU tar's archive of a folder reads as the folder", async t => {
  const dir = await folder(t);
  await sample(join(dir, 'from'));
  const {stdout} = await promisify(execFile)(
    'tar',
    ['-c', '-C', join(dir, 'from'), '.'],
    {encoding: 'buffer', maxBuffer: Infinity},
  );
  await unpackTree(Readable.from([stdout]), join(dir, 'to'));
  assert.equal(
    await digestOf(join(dir, 'to')),
    await digestOf(join(dir, 'from')),
  );
});

for (const [how, tar, said] of [
  ['is not there', undefined, /needs tar on the PATH/u],
  ['ends early', '#!/bin/sh\necho no >&2\nexit 3\n', /tar exited with 3: no$/u],
] as const) {
  test(`unpacking fails with why when the tar ${how}, once the archive has come whole`, async t => {
    const dir = await folder(t);
    const {PATH} = process.env;
    t.after(async () => {
      process.env.PATH = PATH;
    });
    if (tar !== undefined) {
      await writeFile(join(dir, 'tar'), tar, {mode: 0o755});
    }
    process.env.PATH = dir;
    let whole = false;
    async function* slow() {
      yield Buffer.alloc(512, 1);
      // The tar is over long before the archive is.
      await delay(200);
      yield Buffer.alloc(512, 1);
      whole = true;
    }
    await assert.rejects(unpackTree(slow(), join(dir, 'into')), said);
    assert.ok(whole);
  });
}
