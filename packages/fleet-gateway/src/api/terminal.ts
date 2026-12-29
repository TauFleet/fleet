/**
 * fleet.box.v1's `Box.Terminal`, the one method of a box's API the gateway
 * serves itself, through the box's driver (../boxes/driver.ts), every other
 * being its helper's: the call is the terminal, which runs while it lasts.
 * A call that ends before the terminal's program does hangs the terminal
 * up. A browser, which cannot make such a call, runs one over a WebSocket
 * (../http/terminals.ts).
 * @module @sleepymug/fleet-gateway/api/terminal
 */

import {posix} from 'node:path';
import {create, type MessageInitShape} from '@bufbuild/protobuf';
import {
  Code,
  ConnectError,
  createContextKey,
  type ConnectRouter,
} from '@connectrpc/connect';
import {
  Box,
  type TerminalRequest,
  type TerminalResponse,
  TerminalResponseSchema,
  type TerminalSize,
  type TerminalStart,
} from '@sleepymug/fleet-protocol/box';
import {principalOf, type Principal} from '../users/principal.ts';
import type {DriverTerminal, TerminalSpec} from '../boxes/driver.ts';
import type {FleetGateway} from '../gateway.ts';

/** The box whose terminal a call runs, from the call's path. */
export const TERMINAL_BOX: ReturnType<typeof createContextKey<string>> =
  createContextKey<string>('');

/** How long a terminal's program has after SIGHUP, unless the call says. */
const DEFAULT_GRACE_MS = 2000;

/** The route of `Box.Terminal`, each call run by `gateway`. */
export function terminalRoutes(
  gateway: FleetGateway,
): (router: ConnectRouter) => void {
  return router =>
    router.service(Box, {
      terminal: (requests, ctx) =>
        runTerminal(
          {
            gateway,
            box: ctx.values.get(TERMINAL_BOX),
            by: principalOf(ctx),
            signal: ctx.signal,
          },
          requests,
        ),
    });
}

/** A terminal asked for, and by whom. */
export interface AskedTerminal {
  readonly gateway: FleetGateway;
  /** The box it runs in, which `by` must manage, and is started. */
  readonly box: string;
  readonly by: Principal;
  /** Aborted once whoever asked is gone, which hangs it up. */
  readonly signal: AbortSignal;
}

/** Run a terminal, as `requests` say, giving what it says. */
export async function* runTerminal(
  {gateway, box, by, signal}: AskedTerminal,
  requests: AsyncIterable<TerminalRequest>,
): AsyncGenerator<TerminalResponse> {
  const iterator = requests[Symbol.asyncIterator]();
  const first = await iterator.next();
  if (first.done === true || first.value.request.case !== 'start') {
    throw invalid('a terminal starts with what to run');
  }
  const start = first.value.request.value;
  const running = await gateway.boxes.terminal(box, by, specOf(start));
  const grace = start.graceMs === 0 ? DEFAULT_GRACE_MS : start.graceMs;
  const hangUp = (): void => {
    void running.end(grace);
  };
  signal.addEventListener('abort', hangUp);
  void takeInput(running, iterator);
  try {
    yield response({case: 'started', value: {pid: running.pid}});
    for await (const chunk of running.output) {
      yield response({case: 'output', value: chunk});
    }
    yield response({case: 'exit', value: await running.exited});
  } finally {
    signal.removeEventListener('abort', hangUp);
    hangUp();
  }
}

/** The terminal a call starts, as its driver runs it. */
function specOf({program, size, term}: TerminalStart): TerminalSpec {
  const argv = program?.argv ?? [];
  if (argv.length === 0 || argv[0] === '') {
    throw invalid('a program is its argv, the program first');
  }
  const cwd =
    program?.cwd === undefined || program.cwd === '' ? '/' : program.cwd;
  if (!posix.isAbsolute(cwd)) {
    throw invalid(`the working folder ${cwd} is not an absolute path`);
  }
  return {
    argv,
    cwd,
    env: {...program?.env, TERM: term === '' ? 'xterm-256color' : term},
    cols: columns(size),
    rows: rows(size),
  };
}

/** Type and resize as the caller asks, until it sends no more. */
async function takeInput(
  running: DriverTerminal,
  requests: AsyncIterator<TerminalRequest>,
): Promise<void> {
  try {
    for (;;) {
      const next = await requests.next();
      if (next.done === true) return;
      const {request} = next.value;
      if (request.case === 'input') {
        running.write(request.value);
      } else if (request.case === 'resize') {
        const size = request.value;
        await running.resize(columns(size), rows(size)).catch(() => {});
      }
    }
  } catch {
    // A caller that breaks off sends no more.
  }
}

function response(
  value: MessageInitShape<typeof TerminalResponseSchema>['response'],
): TerminalResponse {
  return create(TerminalResponseSchema, {response: value});
}

function invalid(message: string): ConnectError {
  return new ConnectError(`fleet: ${message}`, Code.InvalidArgument);
}

/** The columns `size` says, 80 unless it says some. */
function columns(size: TerminalSize | undefined): number {
  return size === undefined || size.cols === 0 ? 80 : size.cols;
}

/** The rows `size` says, 24 unless it says some. */
function rows(size: TerminalSize | undefined): number {
  return size === undefined || size.rows === 0 ? 24 : size.rows;
}
