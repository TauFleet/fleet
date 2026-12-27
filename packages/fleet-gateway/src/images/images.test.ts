import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {test} from 'node:test';
import {recordsOf, serving} from '../test.util.ts';

test('an image the backend lists is admitted by a name once it passes the check, and a box made with the name runs it on', async t => {
  const {client, gateway, driver} = await serving(t);
  const report = await client.images.check({image: 'tools'});
  assert.equal(report.compatible, true);
  assert.deepEqual(
    report.requirements.map(({name, met}) => `${name} ${String(met)}`),
    [
      'platform true',
      'sh true',
      'kill true',
      'bash true',
      'tar true',
      'node true',
      'helper true',
    ],
  );
  const admitted = await client.images.admit({
    name: 'tools',
    image: 'tools',
    description: 'More tools.',
  });
  assert.equal(admitted.ref, 'tools');
  assert.equal(admitted.id, report.id);
  assert.equal(admitted.nodeVersion, process.version);
  await gateway.images.defaultImage();
  assert.deepEqual(
    (await client.imageList()).map(image => image.name),
    ['default', 'tools'],
  );
  const box = await client.create({image: 'tools'});
  assert.equal((await box.info()).image, 'tools');
  const plain = await client.create({});
  assert.equal((await plain.info()).image, 'default');
  await client.images.remove({name: 'tools'});
  assert.deepEqual(
    (await client.imageList()).map(image => image.name),
    ['default'],
  );
  await box.start();
  assert.equal((await box.info()).image, 'tools');
  // Its README says what it runs, as admitted when it was made.
  const readme = await readFile(
    join(driver.root(box.id), 'fleet', 'README.md'),
    'utf8',
  );
  assert.match(
    readme,
    /^# This box\n\nIt runs the image `tools`, `tools`: More tools\.\nIts programs run as root, with Node\.js v[\d.]+ at \/\S+, and `\/bin\/sh`, `kill`, `bash` and `tar` on the PATH\.\n/u,
  );
  // A box from another image, with the same services, has a tree of its own.
  await plain.start();
  const treeOf = async (id: string): Promise<string | undefined> => {
    const record = await recordsOf(gateway).boxes.get(id);
    return record?.installedTree;
  };
  assert.notEqual(await treeOf(box.id), await treeOf(plain.id));
});
