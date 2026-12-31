import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mountsOf} from './mounts.ts';

test('a mount is a volume, a path, which may have a colon, and whether it is read alone', () => {
  assert.deepEqual(mountsOf(['vol-1:/data', 'vol-2:/a:b:ro']), [
    {volume: 'vol-1', path: '/data', readOnly: false},
    {volume: 'vol-2', path: '/a:b', readOnly: true},
  ]);
  assert.throws(() => mountsOf(['/data']), /a mount is <volume>:<path>/u);
});
