import {expect, test} from 'vitest';
import {mountsIn} from './mounts.ts';

test('volumes are read a line each, a path keeping its own colon', () => {
  expect(mountsIn('\n vol-1:/data \nvol-2:/a:b:ro\n')).toEqual([
    {volume: 'vol-1', path: '/data', readOnly: false},
    {volume: 'vol-2', path: '/a:b', readOnly: true},
  ]);
  expect(() => mountsIn('/data')).toThrow('/data is not volume:/path');
});
