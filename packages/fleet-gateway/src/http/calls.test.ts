import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {test} from 'node:test';
import type {Request, Response} from '@sleepymug/fleet-protocol/net';
import {serving} from '../test.util.ts';
import {Callers} from './callers.ts';
import {Calls} from './calls.ts';

test('a call whose caller goes while who calls is looked up is neither served nor answered', async t => {
  const {gateway, token} = await serving(t);
  const logs: string[] = [];
  const log = (message: string): void => {
    logs.push(message);
  };
  const calls = new Calls(gateway, new Callers(gateway.users, log), log);
  for (const said of [token, 'no token of any user']) {
    const req: unknown = {
      url: '/fleet.gateway.v1.Boxes/Create',
      headers: {authorization: `Bearer ${said}`},
    };
    // Whatever is asked of the answer fails: it has nothing but its close.
    const res = new EventEmitter() as Response;
    const served = calls.fromClients(req as Request, res);
    res.emit('close');
    await served;
  }
  assert.deepEqual(logs, []);
});
