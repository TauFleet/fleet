import assert from 'node:assert/strict';
import {once} from 'node:events';
import {test} from 'node:test';
import {create, type MessageInitShape} from '@bufbuild/protobuf';
import {
  sizeDelimitedDecodeStream,
  sizeDelimitedEncode,
} from '@bufbuild/protobuf/wire';
import {
  TerminalRequestSchema,
  TerminalResponseSchema,
} from '@sleepymug/fleet-protocol/box';
import {TERMINAL_PROTOCOL, terminalPath} from '@sleepymug/fleet-protocol/wire';
import {TestGateway} from '../testing.ts';

/** What `socket` is sent, until it closes. */
async function* bytesOf(socket: WebSocket): AsyncGenerator<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let wake = Promise.withResolvers<void>();
  let isOpen = true;
  const heard = (): void => {
    wake.resolve();
    wake = Promise.withResolvers();
  };
  socket.addEventListener('message', ({data}) => {
    chunks.push(new Uint8Array(data as ArrayBuffer));
    heard();
  });
  socket.addEventListener('close', () => {
    isOpen = false;
    heard();
  });
  while (isOpen || chunks.length > 0) {
    const chunk = chunks.shift();
    if (chunk === undefined) {
      await wake.promise;
    } else {
      yield chunk;
    }
  }
}

test('a terminal runs over a WebSocket, as a browser opens one, with its messages whole however they are cut', async t => {
  const gateway = await TestGateway.open({tcp: true});
  t.after(() => gateway.close());
  const {id} = await gateway.box();
  const url = new URL(terminalPath(id), gateway.tcp);
  // Node's WebSocket, unlike a browser's, says headers.
  const options = {
    protocols: [TERMINAL_PROTOCOL],
    headers: {authorization: `Bearer ${gateway.token}`},
  };
  const socket = new WebSocket(url, options as never);
  socket.binaryType = 'arraybuffer';
  const responses = bytesOf(socket);
  await once(socket, 'open');
  const encoded = (
    request: MessageInitShape<typeof TerminalRequestSchema>['request'],
  ): Uint8Array =>
    sizeDelimitedEncode(
      TerminalRequestSchema,
      create(TerminalRequestSchema, {request}),
    );
  const start = encoded({
    case: 'start',
    value: {program: {argv: ['sh']}, size: {cols: 80, rows: 24}},
  });
  const typed = encoded({
    case: 'input',
    value: Buffer.from('echo hel""lo; exit 4\n'),
  });
  socket.send(start.slice(0, 3));
  socket.send(Buffer.concat([start.slice(3), typed]));

  let output = '';
  let exit: number | undefined;
  const messages = sizeDelimitedDecodeStream(TerminalResponseSchema, responses);
  for await (const {response} of messages) {
    if (response.case === 'output') {
      output += Buffer.from(response.value).toString();
    }
    if (response.case === 'exit') exit = response.value.code;
  }
  assert.match(output, /hello/u);
  assert.equal(exit, 4);
});
