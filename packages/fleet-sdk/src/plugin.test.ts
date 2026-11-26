import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {cp, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import {equals, fromBinary} from '@bufbuild/protobuf';
import {FileDescriptorSetSchema} from '@bufbuild/protobuf/wkt';

const run = promisify(execFile);
const HERE = dirname(fileURLToPath(import.meta.url));
/** buf, a dev dependency of the package's own. */
const BUF = join(HERE, '..', 'node_modules', '.bin', 'buf');

test('buf generate with protoc-gen-fleet gives the schema as buf build makes it, its comments and the files it imports with it', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'fleet-sdk-plugin-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  await cp(join(HERE, '..', 'src', 'test-proto'), join(dir, 'proto'), {
    recursive: true,
  });
  await writeFile(join(dir, 'proto', 'buf.yaml'), 'version: v2\n');
  await writeFile(
    join(dir, 'proto', 'buf.gen.yaml'),
    [
      'version: v2',
      'plugins:',
      `  - local: [${JSON.stringify(process.execPath)}, ${JSON.stringify(join(HERE, 'protoc-gen-fleet.js'))}]`,
      `    out: ${JSON.stringify(join(dir, 'gen'))}`,
      '',
    ].join('\n'),
  );
  await run(BUF, ['generate'], {cwd: join(dir, 'proto')});
  await run(BUF, ['build', '--output', join(dir, 'schema.binpb')], {
    cwd: join(dir, 'proto'),
  });

  const generated = await readFile(join(dir, 'gen', 'descriptors.ts'), 'utf8');
  const encoded = /Buffer\.from\("([A-Za-z0-9+/=]+)", 'base64'\)/u.exec(
    generated,
  )?.[1];
  assert.ok(encoded !== undefined, generated);
  const schema = fromBinary(
    FileDescriptorSetSchema,
    Buffer.from(encoded, 'base64'),
  );
  assert.deepEqual(
    schema.file.map(file => file.name),
    [
      'google/protobuf/duration.proto',
      'google/protobuf/timestamp.proto',
      'notes/v1/notes.proto',
    ],
  );
  assert.ok(
    schema.file
      .find(file => file.name === 'notes/v1/notes.proto')
      ?.sourceCodeInfo?.location.some(
        location =>
          location.leadingComments ===
          ' Keep a note, and give it back with its number.\n',
      ),
  );
  // Unknown fields aside, as equals has it: buf build's extension of each
  // file, which buf adds.
  assert.ok(
    equals(
      FileDescriptorSetSchema,
      schema,
      fromBinary(
        FileDescriptorSetSchema,
        await readFile(join(dir, 'schema.binpb')),
      ),
    ),
  );
});
