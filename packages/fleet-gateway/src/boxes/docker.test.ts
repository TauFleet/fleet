import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {createServer, type IncomingMessage} from 'node:http';
import type {Socket} from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {until} from '../test.util.ts';
import {DockerDriver} from './docker.ts';

/** What the fake daemon saw. */
interface Seen {
  execs: Array<{container: string; body: Record<string, unknown>}>;
  starts: Array<Record<string, unknown>>;
  resizes: string[];
  runs: string[][];
}

/**
 * A request's body, as JSON; `head`, what came after an upgrade's headers, is
 * where a Node before 26 leaves its body.
 */
async function bodyOf(
  req: IncomingMessage,
  head: Buffer = Buffer.alloc(0),
): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [head];
  for await (const chunk of req) {
    chunks.push(chunk as Buffer);
  }
  const text = Buffer.concat(chunks).toString();
  return text === '' ? {} : (JSON.parse(text) as Record<string, unknown>);
}

/**
 * A daemon on a Unix socket that runs each terminal as an echo of what is
 * typed, which a SIGHUP ends with 129.
 */
async function fakeDocker(socket: string): Promise<{
  seen: Seen;
  close: () => Promise<void>;
}> {
  const seen: Seen = {execs: [], starts: [], resizes: [], runs: []};
  const execs = new Map<string, {cmd: string[]; tty: boolean}>();
  let terminal: Socket | undefined;
  let exitCode: number | null = null;
  const server = createServer((req, res) => {
    void (async () => {
      const url = req.url ?? '';
      const made = /^\/containers\/([^/]+)\/exec$/u.exec(url);
      if (made !== null) {
        const body = await bodyOf(req);
        const id = `exec-${String(execs.size)}`;
        execs.set(id, {cmd: body.Cmd as string[], tty: body.Tty === true});
        seen.execs.push({container: made[1] ?? '', body});
        res.end(JSON.stringify({Id: id}));
      } else if (url.includes('/resize')) {
        seen.resizes.push(url);
        res.end();
      } else if (url.endsWith('/json')) {
        res.end(
          JSON.stringify({
            Running: exitCode === null,
            ExitCode: exitCode,
            Pid: 4242,
          }),
        );
      } else {
        res.statusCode = 404;
        res.end(JSON.stringify({message: `no ${url}`}));
      }
    })();
  });
  server.on('upgrade', (req: IncomingMessage, connection: Socket, head) => {
    void (async () => {
      const id = /^\/exec\/([^/]+)\/start$/u.exec(req.url ?? '')?.[1] ?? '';
      seen.starts.push(await bodyOf(req, head));
      const exec = execs.get(id);
      connection.write(
        'HTTP/1.1 101 UPGRADED\r\nContent-Type: application/vnd.docker.raw-stream\r\nConnection: Upgrade\r\nUpgrade: tcp\r\n\r\n',
      );
      if (exec?.tty === true) {
        terminal = connection;
        connection.on('data', data => connection.write(data));
        return;
      }
      seen.runs.push(exec?.cmd ?? []);
      if (exec?.cmd.at(-1) === 'HUP') {
        exitCode = 129;
        terminal?.end();
      }
      connection.end();
    })();
  });
  await new Promise<void>(resolve => server.listen(socket, resolve));
  return {
    seen,
    close: () =>
      new Promise(resolve => {
        server.closeAllConnections();
        // Upgraded, it is the server's no more: a test that fails leaves it.
        terminal?.destroy();
        server.close(() => resolve());
      }),
  };
}

test("a terminal is an exec of Docker's on a pseudo-terminal, in the box's environment, which a hang-up ends", async t => {
  const dir = await mkdtemp(join(tmpdir(), 'fleet-docker-'));
  const socket = join(dir, 'docker.sock');
  const docker = await fakeDocker(socket);
  const host = process.env.DOCKER_HOST;
  process.env.DOCKER_HOST = `unix://${socket}`;
  t.after(async () => {
    process.env.DOCKER_HOST = host;
    await docker.close();
    await rm(dir, {recursive: true, force: true});
  });
  const driver = new DockerDriver({gatewayDir: dir});
  const terminal = await driver.terminal('box-1', {
    argv: ['bash', '-i'],
    cwd: '/workspace',
    env: {TERM: 'xterm', MODE: 'x'},
    cols: 100,
    rows: 30,
  });
  assert.equal(terminal.pid, 4242);
  const [made] = docker.seen.execs;
  assert.equal(made?.container, 'box-1');
  const cmd = made?.body.Cmd as string[];
  assert.deepEqual(cmd.slice(0, 2), ['/bin/sh', '-c']);
  assert.match(cmd[2] ?? '', /PATH=\/fleet\/bin/u);
  assert.deepEqual(cmd.slice(-2), ['bash', '-i']);
  assert.deepEqual(made?.body.Env, ['TERM=xterm', 'MODE=x']);
  assert.equal(made?.body.WorkingDir, '/workspace');
  assert.equal(made?.body.User, '0');
  assert.equal(made?.body.Tty, true);
  assert.deepEqual(docker.seen.starts[0]?.ConsoleSize, [30, 100]);

  const output = terminal.output[Symbol.asyncIterator]();
  terminal.write(Buffer.from('echo hi\n'));
  assert.equal(
    Buffer.from((await output.next()).value as Uint8Array).toString(),
    'echo hi\n',
  );
  await terminal.resize(120, 40);
  assert.match(docker.seen.resizes[0] ?? '', /h=40&w=120/u);

  await terminal.end(5000);
  assert.deepEqual(await terminal.exited, {code: 129});
  const pidFile = cmd[4] ?? '';
  assert.match(pidFile, /^\/run\/fleet\/terminals\/.+\.pid$/u);
  assert.deepEqual(docker.seen.runs[0]?.slice(-2), [pidFile, 'HUP']);
  await until(
    () => docker.seen.runs.some(run => run.join(' ') === `rm -f ${pidFile}`),
    5000,
    'its process id to be forgotten',
  );
});
