import assert from 'node:assert/strict';
import {test} from 'node:test';
import {create} from '@bufbuild/protobuf';
import type {HandlerContext} from '@connectrpc/connect';
import {
  type SpawnRequest,
  SpawnRequestSchema,
} from '@sleepymug/fleet-protocol/box';
import {boxLayout} from '@sleepymug/fleet-protocol/layout';
import {Processes} from './processes.ts';

test('a spawn cancelled while its program is starting ends the program', async () => {
  const processes = new Processes(
    {PATH: process.env.PATH ?? ''},
    boxLayout('/'),
  );
  const cancel = new AbortController();
  async function* requests(): AsyncGenerator<SpawnRequest> {
    const program = {argv: ['sleep', '5']};
    yield create(SpawnRequestSchema, {
      request: {case: 'start', value: {program}},
    });
  }
  const responses = processes.spawn(requests(), {
    signal: cancel.signal,
  } as HandlerContext);
  const first = responses.next();
  cancel.abort();
  assert.equal((await first).value?.response.case, 'started');
  const {value: last} = await responses.next();
  assert.equal(last?.response.case, 'exit');
  assert.equal(last.response.value.signal, 'SIGTERM');
});
