/**
 * A terminal in a box, over a WebSocket: the messages of
 * `fleet.box.v1.Box.Terminal`, each behind its size, as fleet-protocol's wire
 * says.
 */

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

/** How large a terminal is, in characters. */
export interface Size {
  readonly cols: number;
  readonly rows: number;
}

/** What a terminal tells whoever opened it. */
export interface TerminalEvents {
  readonly onOutput: (bytes: Uint8Array) => void;
  /** It ended: its program's exit code, or none for a connection lost. */
  readonly onEnd: (code: number | undefined) => void;
}

/** A terminal, open. */
export interface Terminal {
  type(text: string): void;
  resize(size: Size): void;
  /** Hang up, after which it tells nothing. */
  close(): void;
}

/** What a terminal runs: a shell, bash, which every image has. */
const SHELL = ['bash', '-l'];

/** Open a terminal in `box`. */
export function openTerminal(
  box: string,
  size: Size,
  {onOutput, onEnd}: TerminalEvents,
): Terminal {
  const url = new URL(terminalPath(box), window.location.origin);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  const socket = new WebSocket(url, TERMINAL_PROTOCOL);
  socket.binaryType = 'arraybuffer';
  const send = (
    request: MessageInitShape<typeof TerminalRequestSchema>['request'],
  ): void => {
    if (socket.readyState !== WebSocket.OPEN) return;
    const message = create(TerminalRequestSchema, {request});
    const bytes = sizeDelimitedEncode(TerminalRequestSchema, message);
    socket.send(new Uint8Array(bytes));
  };
  let isClosed = false;
  const read = async (): Promise<void> => {
    let code: number | undefined;
    const messages = sizeDelimitedDecodeStream(
      TerminalResponseSchema,
      bytesOf(socket),
    );
    for await (const {response} of messages) {
      if (isClosed) return;
      if (response.case === 'output') onOutput(response.value);
      if (response.case === 'exit') code = response.value.code ?? 128;
    }
    if (!isClosed) onEnd(code);
  };
  socket.addEventListener('open', () => {
    send({case: 'start', value: {program: {argv: SHELL}, size}});
  });
  void read();
  return {
    type: text => {
      send({case: 'input', value: new TextEncoder().encode(text)});
    },
    resize: to => {
      send({case: 'resize', value: to});
    },
    close: () => {
      isClosed = true;
      socket.close();
    },
  };
}

/** What `socket` is sent, until it closes. */
function bytesOf(socket: WebSocket): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start: controller => {
      socket.addEventListener('message', ({data}) => {
        controller.enqueue(new Uint8Array(data as ArrayBuffer));
      });
      socket.addEventListener('close', () => {
        controller.close();
      });
    },
  });
}
