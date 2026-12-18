/**
 * Boxes as Docker containers (./driver.ts), through the Docker CLI: each
 * named by its box's id, labelled `fleet.box`, its creator's labels as
 * `fleet.label.<key>`, run as root, with an init as its first process, so
 * that the helper, on the image's Node, is told of the stop that `docker
 * stop` sends, the helper given as the arguments of the image's entrypoint,
 * which runs it, or as the container's command for an image without one,
 * the helper copied in as the container is made, and two folders mounted:
 * the gateway's socket for boxes', which the helper dials, and the box's
 * own socket's, which its programs dial. The images
 * are those Docker has, which it never pulls; a script runs in one in a
 * container of its own, `docker run --rm`, and the helper's check in one
 * made as a box's is, removed after. A terminal is an
 * exec of Docker's own, on a pseudo-terminal Docker makes, through its
 * Engine API (./docker-engine.ts).
 * @module @sleepymug/fleet-gateway/boxes/docker
 */

import {execFile, spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import type {Socket} from 'node:net';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {
  dirEntry,
  treeEntries,
  writeTar,
  type WriteEntry,
} from '@sleepymug/fleet-protocol/pack';
import {
  ADDRESS_VARIABLE,
  BOX_LAYOUT,
  GATEWAY_SOCKET,
  GATEWAY_VARIABLE,
  HELPER_CHECK_VARIABLE,
  HELPER_DIR,
  HELPER_ENTRY,
  TOKEN_VARIABLE,
} from '@sleepymug/fleet-protocol/layout';
import {DockerEngine} from './docker-engine.ts';
import type {
  BoxDriver,
  BoxPlatform,
  ContainerSpec,
  ContainerState,
  DriverTerminal,
  HelperCheckSpec,
  ImageInfo,
  InImage,
  TerminalExit,
  TerminalSpec,
} from './driver.ts';

/** The label every box's container carries. */
export const BOX_LABEL = 'fleet.box';

/** Docker's names of architectures, Go's, by Node's. */
const NODE_ARCH: Record<string, string> = {
  amd64: 'x64',
  arm64: 'arm64',
  arm: 'arm',
  386: 'ia32',
  ppc64le: 'ppc64',
  s390x: 's390x',
  riscv64: 'riscv64',
  loong64: 'loong64',
};

/** Where each terminal's program says its process id, in its box. */
const TERMINALS_DIR = '/run/fleet/terminals';

/**
 * A terminal's program, as `sh -c` runs it, given the file its process id goes
 * in, then the program: it runs in the container's environment, which an exec
 * has, the helper's own variables, the gateway's socket and the box's token,
 * among it, for whoever has the terminal, who owns the box; with the
 * services' commands first on its PATH and the box's own socket as its
 * address of the gateway; and with the
 * process id it keeps as it becomes the program, which ends it.
 */
const TERMINAL_SCRIPT = [
  'pid_file=$1',
  'shift',
  `PATH=${BOX_LAYOUT.bin}\${PATH:+:$PATH}`,
  `${ADDRESS_VARIABLE}=${BOX_LAYOUT.socket}`,
  `export PATH ${ADDRESS_VARIABLE}`,
  `mkdir -p ${TERMINALS_DIR}`,
  'echo $$ > "$pid_file"',
  'exec "$@"',
].join('\n');

/**
 * Signal a terminal's program, as `sh -c` runs it, given the file its process
 * id is in, then the signal; a program just started may not have said it yet.
 */
const SIGNAL_SCRIPT =
  '[ -s "$1" ] || sleep 1; kill -s "$2" "$(cat "$1")" 2>/dev/null';

/** What the Docker driver is built on. */
export interface DockerOptions {
  /** The folder of the gateway's socket for boxes, which each box mounts. */
  gatewayDir: string;
  /** The Docker CLI; `docker` without it. */
  docker?: string;
}

/** The driver whose boxes' containers are Docker's. */
export class DockerDriver implements BoxDriver {
  private readonly docker: string;
  private engine: Promise<DockerEngine> | undefined;
  private where: Promise<BoxPlatform> | undefined;

  constructor(private readonly options: DockerOptions) {
    this.docker = options.docker ?? 'docker';
  }

  readonly isolates = true;
  readonly helperUid = 0;

  async create({
    id,
    image,
    node,
    helper,
    socketDir,
    env,
    labels,
    token,
  }: ContainerSpec): Promise<void> {
    const environment = {
      ...env,
      [GATEWAY_VARIABLE]: `${BOX_LAYOUT.gatewayDir}/${GATEWAY_SOCKET}`,
    };
    // The token from Docker's own environment, so that it is on no command
    // line.
    await this.run(
      helperContainer(image, node, [
        '--name',
        id,
        '--label',
        BOX_LABEL,
        ...Object.entries(labels).flatMap(([key, value]) => [
          '--label',
          `fleet.label.${key}=${value}`,
        ]),
        ...Object.entries(environment).flatMap(([key, value]) => [
          '--env',
          `${key}=${value}`,
        ]),
        '--env',
        TOKEN_VARIABLE,
        '--mount',
        `type=bind,source=${this.options.gatewayDir},target=${BOX_LAYOUT.gatewayDir}`,
        '--mount',
        `type=bind,source=${socketDir},target=${BOX_LAYOUT.boxDir}`,
      ]),
      {[TOKEN_VARIABLE]: token},
    );
    await this.copyHelper(id, helper);
  }

  platform(): Promise<BoxPlatform> {
    this.where ??= this.run([
      'version',
      '--format',
      '{{.Server.Os}} {{.Server.Arch}}',
    ]).then(
      found => platformOf(found),
      (error: unknown) => {
        this.where = undefined;
        throw error;
      },
    );
    return this.where;
  }

  async inspectImage(ref: string): Promise<ImageInfo | undefined> {
    let found: string;
    try {
      found = await this.run([
        'image',
        'inspect',
        '--format',
        '{{json .}}',
        ref,
      ]);
    } catch (error) {
      if (/no such (?:object|image)/iu.test(messageOf(error))) {
        return undefined;
      }
      throw error;
    }
    const inspected = JSON.parse(found) as {
      Id: string;
      Os: string;
      Architecture: string;
      Config?: {Entrypoint?: string[] | null};
    };
    return {
      id: inspected.Id,
      ...platformOf(`${inspected.Os} ${inspected.Architecture}`),
      entrypoint: inspected.Config?.Entrypoint ?? [],
    };
  }

  async runInImage(id: string, script: string): Promise<InImage> {
    try {
      return {
        ran: true,
        stdout: await this.run([
          'run',
          '--rm',
          '--pull',
          'never',
          '--user',
          '0',
          '--entrypoint',
          '/bin/sh',
          id,
          '-c',
          script,
        ]),
      };
    } catch (error) {
      return {ran: false, error: messageOf(error)};
    }
  }

  async checkHelper({image, node, helper}: HelperCheckSpec): Promise<InImage> {
    let id: string;
    try {
      id = await this.run(
        helperContainer(image, node, [
          '--env',
          `${GATEWAY_VARIABLE}=${BOX_LAYOUT.gatewayDir}/${GATEWAY_SOCKET}`,
          '--env',
          `${TOKEN_VARIABLE}=check`,
          '--env',
          `${HELPER_CHECK_VARIABLE}=1`,
        ]),
      );
    } catch (error) {
      return {ran: false, error: messageOf(error)};
    }
    try {
      await this.copyHelper(id, helper);
      return {ran: true, stdout: await this.run(['start', '--attach', id])};
    } catch (error) {
      return {ran: false, error: messageOf(error)};
    } finally {
      await this.run(['rm', '--force', id]).catch(() => {});
    }
  }

  async start(id: string): Promise<void> {
    await this.run(['start', id]);
  }

  async stop(id: string): Promise<void> {
    await this.run(['stop', id]);
  }

  async remove(id: string): Promise<void> {
    await this.run(['rm', '--force', id]);
  }

  async state(id: string): Promise<ContainerState> {
    try {
      const running = await this.run([
        'container',
        'inspect',
        '--format',
        '{{.State.Running}}',
        id,
      ]);
      return running === 'true' ? 'running' : 'stopped';
    } catch (error) {
      if (
        /no such (?:object|container)/iu.test(String((error as Error).message))
      ) {
        return 'missing';
      }
      throw error;
    }
  }

  async terminal(id: string, spec: TerminalSpec): Promise<DriverTerminal> {
    this.engine ??= DockerEngine.of(this.docker).catch((error: unknown) => {
      this.engine = undefined;
      throw error;
    });
    const engine = await this.engine;
    const pidFile = `${TERMINALS_DIR}/${randomUUID()}.pid`;
    const exec = await engine.createExec(id, {
      Cmd: ['/bin/sh', '-c', TERMINAL_SCRIPT, 'sh', pidFile, ...spec.argv],
      Env: Object.entries(spec.env).map(([key, value]) => `${key}=${value}`),
      WorkingDir: spec.cwd,
      User: '0',
      Tty: true,
      AttachStdin: true,
      AttachStdout: true,
      AttachStderr: true,
    });
    const socket = await engine.startExec(exec, {
      Tty: true,
      ConsoleSize: [spec.rows, spec.cols],
    });
    return new DockerTerminal(
      engine,
      id,
      exec,
      pidFile,
      await pidOf(engine, exec),
      socket,
    );
  }

  /**
   * Copy the helper into a container, as an archive at its root, whose missing
   * folders Docker makes, as `/opt` of an image without one.
   */
  private async copyHelper(id: string, helper: string): Promise<void> {
    await this.feed(['cp', '-', `${id}:/`], writeTar(helperEntries(helper)));
  }

  /** Run the Docker CLI with `args`, `input` its stdin. */
  private async feed(
    args: string[],
    input: AsyncIterable<Uint8Array>,
  ): Promise<void> {
    const child = spawn(this.docker, args, {stdio: ['pipe', 'ignore', 'pipe']});
    let stderr = '';
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk;
    });
    const closed = new Promise<number | null>((resolve, reject) => {
      child.once('error', reject);
      child.once('close', resolve);
    });
    await pipeline(Readable.from(input), child.stdin).catch(() => {});
    const code = await closed;
    if (code !== 0) {
      throw new Error(
        `fleet: docker ${args[0]} failed: ${stderr.trim() || `exit ${String(code)}`}`,
      );
    }
  }

  /**
   * Run the Docker CLI with `args`, and with `env` added to its environment.
   */
  private run(
    args: string[],
    env: Record<string, string> = {},
  ): Promise<string> {
    return new Promise((resolve, reject) => {
      execFile(
        this.docker,
        args,
        {env: {...process.env, ...env}},
        (error, stdout, stderr) => {
          if (error === null) {
            resolve(stdout.trim());
          } else {
            reject(
              new Error(
                `fleet: docker ${args[0]} failed: ${stderr.trim() || error.message}`,
                {cause: error},
              ),
            );
          }
        },
      );
    });
  }
}

/**
 * `docker create`'s arguments for a container that runs the helper as a box's
 * does, `options` before its image: as root, with an init first, the image's
 * Node and the helper given to the image's entrypoint, or run as the
 * container's command for an image without one.
 */
function helperContainer(
  image: string,
  node: string,
  options: string[],
): string[] {
  return [
    'create',
    '--init',
    '--pull',
    'never',
    '--user',
    '0',
    ...options,
    image,
    node,
    HELPER_ENTRY,
  ];
}

/** The helper's entries, at its place in a box, for an archive at its root. */
async function* helperEntries(helper: string): AsyncGenerator<WriteEntry> {
  const at = HELPER_DIR.slice(1);
  yield dirEntry(at);
  yield* treeEntries(helper, at);
}

/** A platform as Docker says it, `<os> <arch>`, in Node's names. */
function platformOf(found: string): BoxPlatform {
  const [os = '', arch = ''] = found.trim().split(' ');
  return {os, arch: NODE_ARCH[arch] ?? arch};
}

/** An error's message, as the Docker CLI said it. */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * An exec's process id, once Docker knows it, a moment after it starts; 0 for
 * one that has exited first.
 */
async function pidOf(engine: DockerEngine, exec: string): Promise<number> {
  for (let tries = 0; tries < 50; tries++) {
    const info = await engine.inspectExec(exec);
    if (info.Pid > 0 || !info.Running) return info.Pid;
    await delay(20);
  }
  return 0;
}

/** A terminal that is an exec of Docker's, its streams on one connection. */
class DockerTerminal implements DriverTerminal {
  readonly exited: Promise<TerminalExit>;
  private ending: Promise<void> | undefined;
  private done = false;

  constructor(
    private readonly engine: DockerEngine,
    private readonly box: string,
    private readonly exec: string,
    private readonly pidFile: string,
    readonly pid: number,
    private readonly socket: Socket,
  ) {
    this.exited = new Promise<void>(resolve => {
      socket.once('close', () => {
        resolve();
      });
    }).then(async () => {
      this.done = true;
      void engine.run(box, ['rm', '-f', pidFile]).catch(() => {});
      return {code: await this.exitCode()};
    });
    // A terminal whose box is lost, or that ends otherwise, ends.
    this.exited.catch(() => {});
  }

  get output(): AsyncIterable<Uint8Array> {
    return this.socket;
  }

  write(data: Uint8Array): void {
    this.socket.write(data);
  }

  async resize(cols: number, rows: number): Promise<void> {
    await this.engine.resizeExec(this.exec, cols, rows);
  }

  end(graceMs: number): Promise<void> {
    this.ending ??= (async () => {
      if (!this.done) await this.signal('HUP');
      const exited = this.exited.then(
        () => true,
        () => true,
      );
      if (
        !this.done &&
        !(await Promise.race([exited, delay(graceMs, false, {ref: false})]))
      ) {
        await this.signal('KILL');
      }
      // A box that cannot be reached any more takes its terminal along.
      if (
        !(await Promise.race([exited, delay(graceMs, false, {ref: false})]))
      ) {
        this.socket.destroy();
      }
      await exited;
    })();
    return this.ending;
  }

  private async signal(name: string): Promise<void> {
    await this.engine
      .run(this.box, ['/bin/sh', '-c', SIGNAL_SCRIPT, 'sh', this.pidFile, name])
      .catch(() => {});
  }

  /** The exit code Docker says, once it has seen the program exit. */
  private async exitCode(): Promise<number> {
    for (let tries = 0; tries < 50; tries++) {
      const info = await this.engine.inspectExec(this.exec);
      if (!info.Running && info.ExitCode !== null) return info.ExitCode;
      await delay(20);
    }
    throw new Error(`fleet: Docker says the exec ${this.exec} still runs`);
  }
}
