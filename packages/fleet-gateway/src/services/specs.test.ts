import assert from 'node:assert/strict';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {Database} from '../db/database.ts';
import {systemPlatform} from '../platform.ts';
import {Store} from '../store/store.ts';
import type {Spec} from './records.ts';
import {Specs} from './specs.ts';

test("a service's commands are its package's programs that are in the package", async t => {
  const dir = await mkdtemp(join(tmpdir(), 'fleet-specs-'));
  const db = await Database.open(join(dir, 'fleet.db'));
  t.after(async () => {
    await db.close();
    await rm(dir, {recursive: true, force: true});
  });
  const store = new Store(join(dir, 'store'), db, systemPlatform());
  const bin = {
    tool: './bin/tool.js',
    dotted: '..tool.js',
    above: '..',
    beside: '../other/tool.js',
    around: 'bin/../..',
    absolute: '/bin/sh',
  };
  const digest = await store.make(at =>
    writeFile(join(at, 'package.json'), JSON.stringify({name: 'tools', bin})),
  );
  const specs = new Specs(db, store);
  const spec: Partial<Spec> = {name: 'tools', package: digest};
  assert.deepEqual(await specs.bin(spec as Spec), {
    tool: 'bin/tool.js',
    dotted: '..tool.js',
  });
});
