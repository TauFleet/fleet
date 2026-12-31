/**
 * Boxes as folders on this machine (./driver.ts), for tests, and for trying
 * fleet out without Docker: each box's "container" is its folder, which roots
 * its layout, its own socket's folder and the volumes it mounts
 * (../volumes/local.ts) linked into it, and the helper as built, run on this
 * machine's Node, as the process the box runs while it is started, which ends
 * as the driver closes; a terminal, a program on a pseudo-terminal of
 * node-pty's, run on this machine too, in the box's environment as the helper
 * gives it. Every image is this machine itself, with no entrypoint, its script
 * run by this machine's `/bin/sh`, and the helper's check as its helpers run.
 * Nothing isolates such a box: its programs run as whoever runs the gateway.
 * @module @sleepymug/fleet-gateway/boxes/local
 */

import {execFile, spawn, type ChildProcess} from 'node:child_process';
import {mkdir, rm, symlink} from 'node:fs/promises';
import {constants} from 'node:os';
import {createRequire} from 'node:module';
import {dirname, join} from 'node:path';
import {PassThrough} from 'node:stream';
import {setTimeout as delay} from 'node:timers/promises';
import {promisify} from 'node:util';
import {
  ADDRESS_VARIABLE,
  boxLayout,
  GATEWAY_VARIABLE,
  HELPER_CHECK_VARIABLE,
  ROOT_VARIABLE,
  TOKEN_VARIABLE,
} from '@sleepymug/fleet-protocol/layout';
import type {IPty} from 'node-pty';
import {messageOf} from '../util/error.ts';
import {LocalVolumes} from '../volumes/local.ts';
import type {
  BoxDriver,
  BoxPlatform,
  ContainerSpec,
  ContainerState,
  DriverTerminal,
  ImageInfo,
  InImage,
  TerminalExit,
  TerminalSpec,
} from './driver.ts';

/** The helper's program, as fleet-box is built beside this package. */
const HELPER = join(
  dirname(
    createRequire(import.meta.url).resolve('@sleepymug/fleet-box/package.json'),
  ),
  'lib',
  'helper',
  'main.js',
);

interface LocalBox {
  spec: ContainerSpec;
  root: string;
  process?: ChildProcess;
}

/** What the local driver is built on. */
export interface LocalOptions {
  /** The folder the boxes' folders are in. */
  dir: string;
  /** The folder the folders of the volumes they mount are in. */
  volumesDir: string;
  /** The gateway's socket for boxes, which each helper dials. */
  gatewaySocket: string;
  /** Where each helper's stderr goes; nowhere without it. */
  log?: (message: string) => void;
}

/** The driver whose boxes are folders on this machine. */
export class LocalDriver implements BoxDriver {
  /** A box is a folder here, its programs run as the gateway's own user. */
  readonly isolates = false;
  readonly helperUid: number = process.getuid?.() ?? -1;
  private readonly boxes = new Map<string, LocalBox>();

  readonly volumes: LocalVolumes;

  constructor(private readonly options: LocalOptions) {
    this.volumes = new LocalVolumes(options.volumesDir);
  }

  /** The folder a box's layout is rooted at. */
  root(id: string): string {
    return join(this.options.dir, id);
  }

  async create(spec: ContainerSpec): Promise<void> {
    const root = this.root(spec.id);
    const {boxDir} = boxLayout(root);
    await mkdir(dirname(boxDir), {recursive: true});
    // As a container mounts it.
    await rm(boxDir, {recursive: true, force: true});
    await symlink(spec.socketDir, boxDir);
    await this.volumes.mount(root, spec.mounts);
    this.boxes.set(spec.id, {spec, root});
  }

  async start(id: string): Promise<void> {
    const box = this.find(id);
    if (box.process !== undefined) return;
    const child = spawn(process.execPath, [HELPER], {
      env: {
        ...box.spec.env,
        PATH: box.spec.env.PATH ?? process.env.PATH ?? '',
        [GATEWAY_VARIABLE]: this.options.gatewaySocket,
        [TOKEN_VARIABLE]: box.spec.token,
        [ROOT_VARIABLE]: box.root,
      },
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', (chunk: string) => {
      this.options.log?.(`${id}: ${chunk.trimEnd()}`);
    });
    box.process = child;
    child.once('exit', () => {
      if (box.process === child) box.process = undefined;
    });
    await new Promise<void>((resolve, reject) => {
      child.once('spawn', resolve);
      child.once('error', reject);
    });
  }

  async stop(id: string): Promise<void> {
    const child = this.boxes.get(id)?.process;
    if (child === undefined) return;
    const exited = new Promise<void>(resolve => {
      child.once('exit', () => {
        resolve();
      });
    });
    child.kill('SIGTERM');
    await exited;
  }

  async remove(id: string): Promise<void> {
    await this.stop(id);
    await rm(this.root(id), {recursive: true, force: true});
    this.boxes.delete(id);
  }

  async state(id: string): Promise<ContainerState> {
    const box = this.boxes.get(id);
    if (box === undefined) return 'missing';
    return box.process === undefined ? 'stopped' : 'running';
  }

  async terminal(id: string, spec: TerminalSpec): Promise<DriverTerminal> {
    const box = this.find(id);
    if (box.process === undefined) {
      throw new Error(`fleet: the container of ${id} does not run`);
    }
    const layout = boxLayout(box.root);
    const path = [
      layout.bin,
      ...(spec.env.PATH ?? box.spec.env.PATH ?? process.env.PATH ?? '')
        .split(':')
        .filter(folder => folder !== '' && folder !== layout.bin),
    ].join(':');
    // The helper's own variables too, as a container's terminal has them, for
    // whoever has the terminal, who owns the box.
    const env: Record<string, string> = {
      ...box.spec.env,
      [GATEWAY_VARIABLE]: this.options.gatewaySocket,
      [TOKEN_VARIABLE]: box.spec.token,
      ...spec.env,
      PATH: path,
      [ADDRESS_VARIABLE]: layout.socket,
    };
    const [file = '', ...args] = spec.argv;
    const {spawn: spawnPty} = await import('node-pty');
    return new PtyTerminal(
      spawnPty(file, args, {
        name: env.TERM ?? 'xterm-256color',
        cols: spec.cols,
        rows: spec.rows,
        cwd: spec.cwd,
        env,
      }),
    );
  }

  async platform(): Promise<BoxPlatform> {
    return {os: process.platform, arch: process.arch};
  }

  async inspectImage(ref: string): Promise<ImageInfo> {
    return {
      id: `local:${ref}`,
      os: process.platform,
      arch: process.arch,
      entrypoint: [],
    };
  }

  async runInImage(_id: string, script: string): Promise<InImage> {
    try {
      const {stdout} = await promisify(execFile)('/bin/sh', ['-c', script]);
      return {ran: true, stdout};
    } catch (error) {
      return {ran: false, error: messageOf(error)};
    }
  }

  /** The helper's check, run as a box's helper runs here. */
  async checkHelper(): Promise<InImage> {
    try {
      const {stdout} = await promisify(execFile)(process.execPath, [HELPER], {
        env: {
          ...process.env,
          [GATEWAY_VARIABLE]: this.options.gatewaySocket,
          [TOKEN_VARIABLE]: 'check',
          [HELPER_CHECK_VARIABLE]: '1',
        },
      });
      return {ran: true, stdout};
    } catch (error) {
      return {ran: false, error: messageOf(error)};
    }
  }

  /** Stop every box, whose helpers are this process's own. */
  async close(): Promise<void> {
    await Promise.all([...this.boxes.keys()].map(id => this.stop(id)));
  }

  /** As if a box's container were removed by other means. */
  async lose(id: string): Promise<void> {
    await this.remove(id);
  }

  private find(id: string): LocalBox {
    const box = this.boxes.get(id);
    if (box === undefined) throw new Error(`fleet: no container for ${id}`);
    return box;
  }
}

/** A terminal of node-pty's, on this machine. */
class PtyTerminal implements DriverTerminal {
  readonly exited: Promise<TerminalExit>;
  private readonly stream = new PassThrough();
  private ending: Promise<void> | undefined;
  private done = false;

  constructor(private readonly pty: IPty) {
    pty.onData(data => {
      if (!this.stream.write(data)) {
        pty.pause();
        this.stream.once('drain', () => {
          pty.resume();
        });
      }
    });
    this.exited = new Promise(resolve => {
      pty.onExit(({exitCode, signal}) => {
        this.done = true;
        this.stream.end();
        resolve(
          signal !== undefined && signal !== 0
            ? {signal: signalName(signal)}
            : {code: exitCode},
        );
      });
    });
  }

  get pid(): number {
    return this.pty.pid;
  }

  get output(): AsyncIterable<Uint8Array> {
    return this.stream;
  }

  write(data: Uint8Array): void {
    this.pty.write(Buffer.from(data));
  }

  async resize(cols: number, rows: number): Promise<void> {
    this.pty.resize(cols, rows);
  }

  end(graceMs: number): Promise<void> {
    this.ending ??= (async () => {
      const exited = this.exited.then(() => true);
      // A program that has exited has its process id free for another's.
      if (this.done) return;
      kill(this.pty.pid, 'SIGHUP');
      if (
        !(await Promise.race([exited, delay(graceMs, false, {ref: false})])) &&
        !this.done
      ) {
        kill(this.pty.pid, 'SIGKILL');
      }
      await exited;
    })();
    return this.ending;
  }
}

function kill(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(pid, signal);
  } catch {
    // It has exited already.
  }
}

function signalName(signal: number): string {
  return (
    Object.entries(constants.signals).find(
      ([, number]) => number === signal,
    )?.[0] ?? String(signal)
  );
}
