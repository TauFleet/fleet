import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {mkdir, readdir, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {test} from 'node:test';
import type {ServiceDefinition} from '@sleepymug/fleet';
import type {Spec} from '../services/records.ts';
import {echoService, recordsOf, type Serve, serving} from '../test.util.ts';
import {TestGateway} from '../testing.ts';

/** A tree of one file in the store of `gateway`, by its digest. */
async function treeOf({gateway}: Serve, content: string): Promise<string> {
  return await gateway.store.make(dir =>
    writeFile(join(dir, 'content'), content),
  );
}

/** A package at `version`, in a folder of the test's, to serve echo with. */
async function packageAt({dir}: Serve, version: string): Promise<string> {
  const root = join(dir, `echo-${version}`);
  await mkdir(root);
  const manifest = {name: 'echo', version, files: []};
  await writeFile(join(root, 'package.json'), JSON.stringify(manifest));
  return root;
}

/** Serve `service` until it is registered, then no more, and give its spec. */
async function serveOnce(
  {client, gateway}: Serve,
  service: ServiceDefinition,
): Promise<Spec> {
  const served = await client.serve(service);
  served.close();
  const spec = await recordsOf(gateway).specs.get(served.spec);
  assert.ok(spec);
  return spec;
}

/** The trees of a spec: its package, and its client. */
function treesOf(spec: Spec): string[] {
  return [spec.package, spec.generated];
}

/** What of `digests` the store has, each with both its row and its folder. */
async function kept(served: Serve, digests: string[]): Promise<string[]> {
  const rows = await recordsOf(served.gateway).trees.list();
  const folders = await readdir(served.paths.store);
  assert.deepEqual(folders.sort(), rows.sort(), 'a row for each folder');
  return digests.filter(digest => rows.includes(digest));
}

test('a gateway that starts keeps the specs of the services away, of every id, with their packages and clients, and deletes those before them', async t => {
  const served = await serving(t);
  const echo = await echoService();
  const at = async (version: string): Promise<ServiceDefinition> => ({
    ...echo,
    description: `Says back, as ${version} does.`,
    package: await packageAt(served, version),
  });
  const before = await serveOnce(served, await at('1.0.0'));
  const last = await serveOnce(served, await at('1.1.0'));
  const other = await serveOnce(served, {...(await at('2.0.0')), id: 'other'});
  const specs = [before, last, other];
  const trees = specs.flatMap(treesOf);
  assert.deepEqual(await kept(served, trees), trees);

  await served.restart();
  const records = recordsOf(served.gateway);
  const found = await Promise.all(
    specs.map(({digest}) => records.specs.get(digest)),
  );
  assert.deepEqual(found, [undefined, last, other]);
  assert.deepEqual(await kept(served, trees), [last, other].flatMap(treesOf));
  assert.ok(
    served.logs.includes(
      'deleted what nothing uses: specs, 1; folders of the store, 2',
    ),
    served.logs.join('\n'),
  );
});

test('a box started once the gateway started again has the client of a service that is away', async t => {
  const gateway = await TestGateway.open();
  t.after(() => gateway.close());
  const server = await gateway.fleet.serve(await echoService());
  server.close();
  await gateway.restart();
  const box = await gateway.box();
  assert.ok(existsSync(box.path('/fleet/node_modules/@fleet/echo/index.js')));
});

test('a gateway that starts keeps the helper a box was made with, and deletes it once the box is removed', async t => {
  const served = await serving(t);
  const box = await served.client.create();
  const helper = await treeOf(served, 'the helper of an earlier gateway');
  const record = await recordsOf(served.gateway).boxes.get(box.id);
  assert.ok(record);
  const earlier = {...record, id: 'box-earlier', helper, tokenHash: 'earlier'};
  await recordsOf(served.gateway).boxes.add(earlier);

  await served.restart();
  assert.deepEqual(await kept(served, [helper]), [helper]);
  await recordsOf(served.gateway).boxes.delete('box-earlier');
  await served.restart();
  assert.deepEqual(await kept(served, [helper]), []);
});

test('a gateway that starts deletes the folders no record names, and what one that died left', async t => {
  const served = await serving(t);
  const {store} = served.paths;
  const left = ['a'.repeat(64), '.incoming-1f', '.outgoing-2e'];
  for (const name of left) {
    await mkdir(join(store, name));
    await writeFile(join(store, name, 'content'), name);
  }
  await served.restart();
  const folders = await readdir(store);
  assert.deepEqual(
    left.filter(name => folders.includes(name)),
    [],
  );
});

test('a gateway that cannot stage what it uses, as with Docker down, starts, deletes nothing, and says so', async t => {
  const served = await serving(t);
  const unused = await treeOf(served, 'unused');
  const platform = t.mock.method(served.driver, 'platform', async () => {
    throw new Error('Docker is down');
  });
  await served.restart();
  assert.deepEqual(await kept(served, [unused]), [unused]);
  assert.ok(
    served.logs.includes('what nothing uses is not deleted: Docker is down'),
    served.logs.join('\n'),
  );
  platform.mock.restore();
  await served.restart();
  assert.deepEqual(await kept(served, [unused]), []);
});
