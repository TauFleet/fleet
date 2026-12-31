import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mountOption} from './docker.ts';

test("a mount's path is one field to Docker, whatever is in it, so that it cannot say another option", () => {
  const path = '/x,type=bind,source=/etc,"y"';
  assert.equal(
    mountOption({volume: 'vol-1', path, readOnly: true}),
    'type=volume,source=vol-1,"target=/x,type=bind,source=/etc,""y""",volume-nocopy=true,readonly=true',
  );
});
