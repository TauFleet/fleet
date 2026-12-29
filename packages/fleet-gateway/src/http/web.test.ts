import assert from 'node:assert/strict';
import {mkdir, mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {listen} from '@sleepymug/fleet-protocol/net';
import {Web} from './web.ts';

test("the web UI's files are served below its path, its index for each of its pages, and other paths left to the API", async t => {
  const dir = await mkdtemp(join(tmpdir(), 'fleet-web-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  await mkdir(join(dir, 'assets'));
  await writeFile(join(dir, 'index.html'), '<p>fleet</p>');
  await writeFile(join(dir, 'assets', 'app-1.js'), 'run()');
  const web = await Web.load(dir, assert.fail);
  const listener = await listen('http://127.0.0.1:0', {
    request: (req, res) => {
      if (!web.answer(req, res)) res.writeHead(418).end();
    },
  });
  t.after(() => listener.close());
  const get = async (path: string): Promise<[number, string, string]> => {
    const response = await fetch(`${listener.address}${path}`);
    const cached = response.headers.get('cache-control') ?? '';
    return [response.status, await response.text(), cached];
  };
  const index = [200, '<p>fleet</p>', 'no-cache'];
  for (const path of [
    '/',
    '/ui',
    '/ui/',
    '/ui/boxes/box-1?tab=caps',
    '/ui/users/j.doe',
  ]) {
    assert.deepEqual(await get(path), index);
  }
  const [status, script, cached] = await get('/ui/assets/app-1.js');
  assert.deepEqual([status, script], [200, 'run()']);
  assert.match(cached, /immutable/u);
  assert.equal((await get('/ui/assets/../../secret.txt'))[0], 418);
  assert.equal((await get('/ui/assets/gone.js'))[0], 404);
  assert.equal((await get('/boxes/box-1'))[0], 418);
});
