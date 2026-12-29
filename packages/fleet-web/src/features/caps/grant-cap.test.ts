import {create} from '@bufbuild/protobuf';
import {
  type HeldCap,
  HeldCapSchema,
  type Service,
  ServiceSchema,
} from '@sleepymug/fleet-protocol/gateway';
import {expect, test} from 'vitest';
import {grantable} from './grant-cap.tsx';

function caps(...names: string[]): HeldCap[] {
  return names.map(cap => create(HeldCapSchema, {cap}));
}

function names(offered: HeldCap[]): string[] {
  return offered.map(({cap}) => cap);
}

const MINE = caps('fleet:box/box-1', 'fleet:call', 'notes:call', 'taf:call');

test('a box is offered what its owner holds and it does not, but no instance', () => {
  expect(names(grantable(MINE, caps('taf:call')))).toEqual([
    'fleet:call',
    'notes:call',
  ]);
});

test("another user is offered public services' caps alone", () => {
  const services: Service[] = [
    create(ServiceSchema, {name: 'fleet', public: true}),
    create(ServiceSchema, {name: 'notes', public: true}),
    create(ServiceSchema, {name: 'taf', public: false}),
  ];
  expect(names(grantable(MINE, caps('fleet:call'), services))).toEqual([
    'notes:call',
  ]);
});
