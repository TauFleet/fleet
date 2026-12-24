/**
 * `fleet box sh`: a terminal in a box, as `Box.Terminal` runs it, on this
 * one: what is typed goes to it, raw, what it writes comes here, and its
 * size follows this terminal's; it ends as its program does.
 * @module @sleepymug/fleet/cli/shell
 */

import {create, type MessageInitShape} from '@bufbuild/protobuf';
import {
  type TerminalRequest,
  TerminalRequestSchema,
} from '@sleepymug/fleet-protocol/box';
import type {FleetBox} from '../box.ts';

/** Run `argv` on a terminal in `box`, and give back its exit code. */
export async function shell(box: FleetBox, argv: string[]): Promise<number> {
  const input = process.stdin;
  const output = process.stdout;
  const requests = new Requests();
  requests.push({
    case: 'start',
    value: {
      program: {argv},
      size: sizeOf(output),
      term: process.env.TERM ?? '',
    },
  });
  const onData = (data: Buffer): void => {
    requests.push({case: 'input', value: data});
  };
  const onResize = (): void => {
    requests.push({case: 'resize', value: sizeOf(output)});
  };
  if (input.isTTY) input.setRawMode(true);
  input.on('data', onData);
  output.on('resize', onResize);
  try {
    for await (const {response} of box.api.terminal(requests)) {
      if (response.case === 'output') output.write(response.value);
      if (response.case === 'exit') return response.value.code ?? 128;
    }
    return 128;
  } finally {
    requests.end();
    input.off('data', onData);
    output.off('resize', onResize);
    if (input.isTTY) input.setRawMode(false);
    input.pause();
  }
}

function sizeOf(output: NodeJS.WriteStream): {cols: number; rows: number} {
  return {cols: output.columns ?? 80, rows: output.rows ?? 24};
}

/**
 * A terminal's requests, sent as they are pushed, until they end, what is not
 * sent by then dropped.
 */
class Requests implements AsyncIterable<TerminalRequest> {
  private readonly queue: TerminalRequest[] = [];
  private wake: (() => void) | undefined;
  private ended = false;

  push(
    request: MessageInitShape<typeof TerminalRequestSchema>['request'],
  ): void {
    this.queue.push(create(TerminalRequestSchema, {request}));
    this.wake?.();
  }

  end(): void {
    this.ended = true;
    this.wake?.();
  }

  async *[Symbol.asyncIterator](): AsyncGenerator<TerminalRequest> {
    while (!this.ended) {
      const next = this.queue.shift();
      if (next !== undefined) {
        yield next;
        continue;
      }
      await new Promise<void>(resolve => {
        this.wake = resolve;
      });
      this.wake = undefined;
    }
  }
}
