/**
 * Docker's Engine API, as far as the Docker driver's terminals use it: an
 * exec, made in a container, started with its streams on the connection
 * that started it, which Docker takes over for them, resized, and
 * inspected; what the Docker CLI cannot do for a program, its `docker exec
 * -t` taking a terminal of its own. The daemon is the one the CLI talks to,
 * on its Unix socket: `$DOCKER_HOST`'s, or the CLI's context's.
 * @module @sleepymug/fleet-gateway/boxes/docker-engine
 */

import {execFile} from 'node:child_process';
import {request, type IncomingMessage} from 'node:http';
import type {Socket} from 'node:net';
import {promisify} from 'node:util';

/** An exec, as Docker makes it. */
export interface ExecSpec {
  Cmd: string[];
  Env?: string[];
  WorkingDir?: string;
  User?: string;
  Tty?: boolean;
  AttachStdin?: boolean;
  AttachStdout?: boolean;
  AttachStderr?: boolean;
}

/** An exec, as Docker inspects it. */
export interface ExecInfo {
  Running: boolean;
  /** Its exit code, once it has exited. */
  ExitCode: number | null;
  /** Its process id, in the daemon's own namespace. */
  Pid: number;
}

/** How an exec starts. */
export interface ExecStart {
  Tty: boolean;
  /** Its terminal's rows, then columns. */
  ConsoleSize?: [number, number];
}

/** The Docker daemon, on its Unix socket. */
export class DockerEngine {
  constructor(private readonly socketPath: string) {}

  /** The daemon the Docker CLI `docker` talks to. */
  static async of(docker: string): Promise<DockerEngine> {
    const host = process.env.DOCKER_HOST || (await contextHost(docker));
    if (!host.startsWith('unix://')) {
      throw new Error(
        `fleet: a box's terminal reaches Docker on its Unix socket, and ${host} is none`,
      );
    }
    return new DockerEngine(host.slice('unix://'.length));
  }

  /** Make an exec in a container, and give back its id. */
  async createExec(container: string, spec: ExecSpec): Promise<string> {
    const made = (await this.call(
      'POST',
      `/containers/${encodeURIComponent(container)}/exec`,
      spec,
    )) as {Id: string};
    return made.Id;
  }

  /**
   * Start an exec: its streams are on the connection given back, which ends
   * as it exits.
   */
  startExec(id: string, start: ExecStart): Promise<Socket> {
    return new Promise((resolve, reject) => {
      const req = request({
        socketPath: this.socketPath,
        method: 'POST',
        path: `/exec/${encodeURIComponent(id)}/start`,
        headers: {
          'content-type': 'application/json',
          connection: 'Upgrade',
          upgrade: 'tcp',
        },
      });
      req.once('upgrade', (_res, socket, head) => {
        if (head.length > 0) socket.unshift(head);
        resolve(socket);
      });
      req.once('response', res => {
        void failureOf(res, 'start an exec').then(reject, reject);
      });
      req.once('error', reject);
      req.end(JSON.stringify({Detach: false, ...start}));
    });
  }

  async resizeExec(id: string, cols: number, rows: number): Promise<void> {
    await this.call(
      'POST',
      `/exec/${encodeURIComponent(id)}/resize?h=${String(rows)}&w=${String(cols)}`,
    );
  }

  async inspectExec(id: string): Promise<ExecInfo> {
    return (await this.call(
      'GET',
      `/exec/${encodeURIComponent(id)}/json`,
    )) as ExecInfo;
  }

  /**
   * Run `argv` in a container to its end, as root, what it writes dropped.
   */
  async run(container: string, argv: string[]): Promise<void> {
    const id = await this.createExec(container, {
      Cmd: argv,
      User: '0',
      AttachStdout: true,
      AttachStderr: true,
    });
    const socket = await this.startExec(id, {Tty: false});
    await new Promise<void>(resolve => {
      socket.once('close', () => {
        resolve();
      });
      socket.resume();
    });
  }

  /** Call the API: its answer, as JSON, or nothing for an empty one. */
  private call(method: string, path: string, body?: unknown): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const req = request(
        {
          socketPath: this.socketPath,
          method,
          path,
          headers:
            body === undefined ? {} : {'content-type': 'application/json'},
        },
        res => {
          if ((res.statusCode ?? 500) >= 300) {
            void failureOf(res, `${method} ${path}`).then(reject, reject);
            return;
          }
          void textOf(res).then(text => {
            resolve(text === '' ? undefined : JSON.parse(text));
          }, reject);
        },
      );
      req.once('error', reject);
      req.end(body === undefined ? undefined : JSON.stringify(body));
    });
  }
}

/** The daemon's address in the context of the Docker CLI `docker`. */
async function contextHost(docker: string): Promise<string> {
  const {stdout} = await promisify(execFile)(docker, [
    'context',
    'inspect',
    '--format',
    '{{.Endpoints.docker.Host}}',
  ]);
  return stdout.trim();
}

/** The error an answer that is not a success says. */
async function failureOf(res: IncomingMessage, what: string): Promise<Error> {
  const text = await textOf(res);
  let message = text.trim();
  try {
    message = (JSON.parse(text) as {message?: string}).message ?? message;
  } catch {
    // Not JSON: the text as it is.
  }
  return new Error(
    `fleet: Docker could not ${what} (${String(res.statusCode)}): ${message}`,
  );
}

async function textOf(res: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of res) {
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
}
