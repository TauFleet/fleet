// The copy case of `pnpm perf` (./run.mjs): copying into a box and out of it,
// each way the SDK has, a large file and a tree of many small ones, each
// checked by its SHA-256, in the box and out, once timed.
import {createHash, randomFillSync} from 'node:crypto';
import {createReadStream, createWriteStream} from 'node:fs';
import {mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {finished} from 'node:stream/promises';

/** A size, `<n>` with K, M or G, binary, as bytes. */
function bytesOf(text, what) {
  const match = /^(\d+)([KMG]?)$/iu.exec(text);
  if (match === null) throw new Error(`--${what} is not a size: ${text}`);
  const power = ['', 'K', 'M', 'G'].indexOf(match[2].toUpperCase());
  return Number(match[1]) * 1024 ** power;
}

/** Write `size` random bytes to `path`, giving back their SHA-256. */
async function randomFile(path, size, block = Buffer.alloc(1 << 20)) {
  const hash = createHash('sha256');
  const out = createWriteStream(path);
  for (let left = size; left > 0; left -= block.length) {
    const chunk = left < block.length ? block.subarray(0, left) : block;
    randomFillSync(chunk);
    hash.update(chunk);
    if (!out.write(Buffer.from(chunk))) {
      await new Promise(resolve => out.once('drain', resolve));
    }
  }
  out.end();
  await finished(out);
  return hash.digest('hex');
}

async function hashOf(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

/**
 * A tree's digest, as `find . -type f | LC_ALL=C sort | xargs sha256sum |
 * sha256sum` says it in its folder: of each file's hash and path, sorted.
 */
function treeDigest(files) {
  const lines = [...files]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([path, hash]) => `${hash}  ./${path}\n`);
  return createHash('sha256').update(lines.join('')).digest('hex');
}

// The tree's names have no spaces, so plain xargs splits them, as busybox's,
// which has no -d, does too; pipefail, so that a step that fails fails it.
const TREE_DIGEST = String.raw`set -o pipefail; cd "$1" && find . -type f | LC_ALL=C sort | xargs sha256sum | sha256sum`;

/** The tree of `count` files of `size` bytes, 100 a folder, under `dir`. */
async function randomTree(dir, count, size) {
  const files = [];
  const block = Buffer.alloc(Math.min(size, 1 << 20) || 1);
  for (let i = 0; i < count; i++) {
    const folder = `d${String(Math.floor(i / 100)).padStart(4, '0')}`;
    if (i % 100 === 0) await mkdir(join(dir, folder), {recursive: true});
    const path = `${folder}/f${String(i).padStart(6, '0')}`;
    files.push([path, await randomFile(join(dir, path), size, block)]);
  }
  return files;
}

function check(what, got, wanted) {
  if (got !== wanted) {
    throw new Error(`${what}: its SHA-256 is ${got}, not ${wanted}`);
  }
}

export default {
  name: 'copy',
  about:
    'a large file and a tree of small ones into a box and out, each way the SDK copies',
  options: {
    size: {type: 'string', default: '1G', about: "the large file's size"},
    files: {type: 'string', default: '10000', about: "the tree's files"},
    'file-size': {type: 'string', default: '4K', about: 'each of their sizes'},
  },

  async run({box: newBox, scratch, measure}, values) {
    const size = bytesOf(values.size, 'size');
    const count = Number(values.files);
    const each = bytesOf(values['file-size'], 'file-size');
    const local = join(scratch, 'local');
    const back = join(scratch, 'back');
    await mkdir(local, {recursive: true});
    await mkdir(back, {recursive: true});

    console.log(
      `  making ${values.size} file and ${count} × ${values['file-size']} tree`,
    );
    const large = join(local, 'large');
    const wanted = await randomFile(large, size);
    const tree = join(local, 'tree');
    const files = await randomTree(tree, count, each);
    const digest = treeDigest(files);

    const box = await newBox();
    const work = (await box.output(['mktemp', '-d'])).trim();
    const inBox = async path =>
      (await box.output(['sha256sum', path])).split(' ')[0];

    await measure('file in, put (tar)', size, () => box.putPath(large, work));
    check('the file put', await inBox(`${work}/large`), wanted);

    await measure('file in, writeFile', size, () =>
      box.api.writeFile(
        (async function* () {
          yield {
            request: {case: 'start', value: {path: `${work}/written`}},
          };
          for await (const chunk of createReadStream(large)) {
            yield {request: {case: 'chunk', value: chunk}};
          }
        })(),
      ),
    );
    check('the file written', await inBox(`${work}/written`), wanted);

    await measure('file out, get (tar)', size, () =>
      box.getPath(`${work}/large`, join(back, 'got')),
    );
    check('the file got', await hashOf(join(back, 'got', 'large')), wanted);

    await measure('file out, readFile', size, () =>
      box.getFile(`${work}/large`, join(back, 'read')),
    );
    check('the file read', await hashOf(join(back, 'read')), wanted);

    // Read, its bytes hashed and kept nowhere: the transport, without a disk.
    let streamed;
    await measure('file out, readFile (not kept)', size, async () => {
      const hash = createHash('sha256');
      for await (const {chunk} of box.api.readFile({path: `${work}/large`})) {
        hash.update(chunk);
      }
      streamed = hash.digest('hex');
    });
    check('the file streamed', streamed, wanted);

    await box.output(['mkdir', '-p', `${work}/tree`]);
    await measure(`tree in, put (${count} files)`, count * each, () =>
      box.putPath(tree, `${work}/tree`),
    );
    check(
      'the tree put',
      (await box.output(['sh', '-c', TREE_DIGEST, 'sh', `${work}/tree`])).split(
        ' ',
      )[0],
      digest,
    );

    await measure(`tree out, get (${count} files)`, count * each, () =>
      box.getPath(`${work}/tree`, join(back, 'tree')),
    );
    const got = [];
    for (const [path] of files) {
      got.push([path, await hashOf(join(back, 'tree', path))]);
    }
    check('the tree got', treeDigest(got), digest);
  },
};
