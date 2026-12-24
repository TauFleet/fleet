import assert from 'node:assert/strict';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {Store} from '../store.ts';
import {type Spec, Specs} from './specs.ts';

test("a service's commands are its package's programs that are in the package", async t => {
  const dir = await mkdtemp(join(tmpdir(), 'fleet-specs-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  const store = new Store(join(dir, 'store'));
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
  const specs = new Specs(join(dir, 'specs'), store);
  const spec: Partial<Spec> = {name: 'tools', package: digest};
  assert.deepEqual(await specs.bin(spec as Spec), {
    tool: 'bin/tool.js',
    dotted: '..tool.js',
  });
});
