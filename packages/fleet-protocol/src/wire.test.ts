import assert from 'node:assert/strict';
import {test} from 'node:test';
import {
  bearer,
  boxPath,
  decodeCaller,
  encodeCaller,
  MESSAGES_PATH,
  routeOf,
  servicePath,
  tokenOf,
} from './wire.ts';

test("a call's path says where it goes, a service or box not named rightly nowhere", () => {
  assert.deepEqual(routeOf(`${servicePath('notes')}/notes.v1.Notes/Add`), {
    kind: 'service',
    name: 'notes',
    path: '/notes.v1.Notes/Add',
  });
  assert.deepEqual(
    routeOf(`${boxPath('box-0123456789abcdef')}/fleet.box.v1.Box/Exec`),
    {kind: 'box', box: 'box-0123456789abcdef', path: '/fleet.box.v1.Box/Exec'},
  );
  assert.deepEqual(routeOf('/fleet.gateway.v1.Boxes/List'), {
    kind: 'gateway',
    path: '/fleet.gateway.v1.Boxes/List',
  });
  assert.deepEqual(routeOf(MESSAGES_PATH), {kind: 'models', path: '/messages'});
  assert.equal(routeOf('/services/Notes/x.Y/Z'), undefined);
  assert.equal(routeOf('/boxes/box-1/fleet.box.v1.Box/Exec'), undefined);
  assert.equal(routeOf('/elsewhere'), undefined);
});

test('a caller goes through its header as it is', () => {
  const caller = decodeCaller(
    encodeCaller({
      from: {
        case: 'box',
        value: {id: 'box-0123456789abcdef', labels: {who: 'me'}, owner: 'ann'},
      },
    }),
  );
  assert.equal(caller.from.case, 'box');
  assert.deepEqual(
    caller.from.case === 'box'
      ? [{...caller.from.value.labels}, caller.from.value.owner]
      : [],
    [{who: 'me'}, 'ann'],
  );
  const client = decodeCaller(
    encodeCaller({from: {case: 'client', value: {user: 'ann'}}}),
  ).from;
  assert.deepEqual(
    client.case === 'client' ? client.value.user : undefined,
    'ann',
  );
});

test('a bearer token is read as said, its scheme in any case', () => {
  assert.equal(tokenOf(bearer('fleet_abc')), 'fleet_abc');
  assert.equal(tokenOf('bearer  fleet_abc'), 'fleet_abc');
  assert.equal(tokenOf('BEARER fleet_abc'), 'fleet_abc');
});
