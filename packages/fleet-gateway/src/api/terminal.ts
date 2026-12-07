/**
 * fleet.box.v1's `Box.Terminal`, the one method of a box's API the gateway
 * serves itself, through the box's driver (../boxes/driver.ts), every other
 * being its helper's: the call is the terminal, which runs while it lasts.
 * A call that ends before the terminal's program does hangs the terminal
 * up.
 * @module @sleepymug/fleet-gateway/api/terminal
 */

import {posix} from 'node:path';
import {create, type MessageInitShape} from '@bufbuild/protobuf';
import {
  Code,
  ConnectError,
  createContextKey,
  type ConnectRouter,
  type HandlerContext,
} from '@connectrpc/connect';
import {
  Box,
  type TerminalRequest,
  type TerminalResponse,
  TerminalResponseSchema,
} from '@sleepymug/fleet-protocol/box';
import {principalOf} from '../auth/principal.ts';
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
        terminal(gateway, ctx.values.get(TERMINAL_BOX), requests, ctx),
    });
}

async function* terminal(
  gateway: FleetGateway,
  box: string,
  requests: AsyncIterable<TerminalRequest>,
  ctx: HandlerContext,
): AsyncGenerator<TerminalResponse> {
  gateway.reach(box, principalOf(ctx));
  const iterator = requests[Symbol.asyncIterator]();
  const first = await iterator.next();
  if (first.done === true || first.value.request.case !== 'start') {
    throw invalid('a terminal starts with what to run');
  }
  const {program, size, term, graceMs} = first.value.request.value;
  const argv = program?.argv ?? [];
  if (argv.length === 0 || argv[0] === '') {
    throw invalid('a program is its argv, the program first');
  }
  const cwd =
    program?.cwd === undefined || program.cwd === '' ? '/' : program.cwd;
  if (!posix.isAbsolute(cwd)) {
    throw invalid(`the working folder ${cwd} is not an absolute path`);
  }
  const running = await gateway.terminal(box, {
    argv,
    cwd,
    env: {...program?.env, TERM: term === '' ? 'xterm-256color' : term},
    cols: dimension(size?.cols, 80),
    rows: dimension(size?.rows, 24),
  });
  const grace = graceMs === 0 ? DEFAULT_GRACE_MS : graceMs;
  const hangUp = (): void => {
    void running.end(grace);
  };
  ctx.signal.addEventListener('abort', hangUp);
  void (async () => {
    try {
      for (
        let next = await iterator.next();
        next.done !== true;
        next = await iterator.next()
      ) {
        const {request} = next.value;
        if (request.case === 'input') {
          running.write(request.value);
        } else if (request.case === 'resize') {
          await running
            .resize(
              dimension(request.value.cols, 80),
              dimension(request.value.rows, 24),
            )
            .catch(() => {});
        }
      }
    } catch {
      // A caller that breaks off sends no more.
    }
  })();
  try {
    yield response({case: 'started', value: {pid: running.pid}});
    for await (const chunk of running.output) {
      yield response({case: 'output', value: chunk});
    }
    yield response({case: 'exit', value: await running.exited});
  } finally {
    ctx.signal.removeEventListener('abort', hangUp);
    hangUp();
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

function dimension(value: number | undefined, otherwise: number): number {
  return value === undefined || value === 0 ? otherwise : value;
}
