import assert from 'node:assert/strict';
import {mkdir, mkdtemp, readdir, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {create} from '@bufbuild/protobuf';
import {FileDescriptorSetSchema} from '@bufbuild/protobuf/wkt';
import {type ServeDeps, serveService} from './serve.ts';

test('a service the gateway does not take leaves nothing of its package staged', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'fleet-serve-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  const root = join(dir, 'tools');
  const temporary = join(dir, 'tmp');
  await mkdir(root);
  await mkdir(temporary);
  const manifest = {name: 'tools', version: '1.0.0', files: []};
  await writeFile(join(root, 'package.json'), JSON.stringify(manifest));
  const {TMPDIR} = process.env;
  process.env.TMPDIR = temporary;
  t.after(() => {
    if (TMPDIR === undefined) {
      delete process.env.TMPDIR;
    } else {
      process.env.TMPDIR = TMPDIR;
    }
  });
  let staged: string[] = [];
  const services = {
    stage: async () => {
      staged = await readdir(temporary);
      throw new Error('not taken');
    },
  };
  await assert.rejects(
    serveService(
      {
        name: 'tools',
        description: 'Tools.',
        schema: create(FileDescriptorSetSchema),
        services: [],
        package: root,
        routes: () => {},
      },
      {
        address: join(dir, 'fleet.sock'),
        token: undefined,
        services: services as unknown as ServeDeps['services'],
        log: () => {},
      },
    ),
    /not taken/u,
  );
  assert.equal(staged.length, 1, 'its package was staged');
  assert.deepEqual(await readdir(temporary), []);
});
