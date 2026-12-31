/**
 * Where a box's container is: what makes, starts, stops and removes it,
 * says whether it runs, and runs a terminal in it; and what knows the
 * images a box may run, as its backend lists them, and runs a script, and
 * the helper's check, in one, for the compatibility check
 * (../images/compat.ts). A container runs the helper, on the image's Node,
 * as the arguments of the image's entrypoint, or as its command for an
 * image without one, the helper copied into it as it is made, told the
 * gateway's socket and its box's token, so the helper dials the gateway
 * once it starts; the driver knows nothing else of the helper. And the box
 * has its own socket's folder, there for its programs, as it is made, and
 * the volumes it mounts, which its driver keeps too (../volumes/driver.ts).
 * Docker's (./docker.ts) by default; a box that is a folder on this
 * machine, for tests and for trying fleet out (./local.ts).
 * @module @sleepymug/fleet-gateway/boxes/driver
 */

import type {VolumeDriver, VolumeMount} from '../volumes/driver.ts';

/** What a driver makes a box's container with. */
export interface ContainerSpec {
  /** The box's id, which names its container. */
  id: string;
  /** The image, as its backend knows it, by its id. */
  image: string;
  /** The image's Node, by its absolute path, which runs the helper. */
  node: string;
  /**
   * fleet-box, the helper's package, staged here with what it depends on,
   * which the driver copies into the container at fleet-protocol's
   * `HELPER_DIR`.
   */
  helper: string;
  /**
   * The folder of the box's own socket, which the gateway serves, the box's
   * programs' way to its services, at fleet-protocol's `boxDir` in it.
   */
  socketDir: string;
  /** The environment of every process in it. */
  env: Readonly<Record<string, string>>;
  labels: Readonly<Record<string, string>>;
  /**
   * The volumes mounted in it, each there already, for as long as the
   * container is. Nothing of the image's is copied into one.
   */
  mounts: readonly VolumeMount[];
  /**
   * The box's token, for its helper, which says it on each of its calls of the
   * gateway.
   */
  token: string;
}

/** Where boxes run, or an image is for, in Node's names: linux and x64. */
export interface BoxPlatform {
  os: string;
  arch: string;
}

/** An image its backend lists. */
export interface ImageInfo extends BoxPlatform {
  /** The image itself, as its backend knows it, such as Docker's `sha256:`. */
  id: string;
  /** Its entrypoint, the program then its arguments; empty for none. */
  entrypoint: string[];
}

/** What a driver runs the helper's check with, in an image. */
export interface HelperCheckSpec {
  /** The image, as its backend knows it, by its id. */
  image: string;
  /** The image's Node, by its absolute path. */
  node: string;
  /** fleet-box, staged, as {@link ContainerSpec.helper} is. */
  helper: string;
}

/** What a script run in an image printed, or why the image could not run it. */
export type InImage = {ran: true; stdout: string} | {ran: false; error: string};

/** Where a container is in its life, as its driver knows it. */
export type ContainerState = 'running' | 'stopped' | 'missing';

/** What a driver runs a terminal with, in a box that runs. */
export interface TerminalSpec {
  /** The program, then its arguments. */
  argv: readonly string[];
  /** Its working folder, absolute. */
  cwd: string;
  /** What it adds to the box's environment, TERM among it. */
  env: Readonly<Record<string, string>>;
  cols: number;
  rows: number;
}

/** How a terminal's program ended: its exit code, or the signal that did. */
export type TerminalExit = {code: number} | {signal: string};

/**
 * A terminal a driver runs: a program on a pseudo-terminal, in a session it
 * leads, with the services' commands first on its PATH, and the helper's own
 * variables, the gateway's socket and the box's token, for whoever has it,
 * who owns the box.
 */
export interface DriverTerminal {
  /** Its program's process id, as the driver knows it. */
  readonly pid: number;
  /**
   * What the terminal writes, read only as fast as it is taken; it ends as the
   * program exits.
   */
  readonly output: AsyncIterable<Uint8Array>;
  /** How its program ended, once its output has ended. */
  readonly exited: Promise<TerminalExit>;
  /** Type into it. */
  write(data: Uint8Array): void;
  resize(cols: number, rows: number): Promise<void>;
  /**
   * Hang it up: SIGHUP for its program, which a shell passes on to its jobs,
   * then SIGKILL after `graceMs`; settles once the program has exited.
   */
  end(graceMs: number): Promise<void>;
}

/** What runs boxes' containers, one driver for all the gateway's boxes. */
export interface BoxDriver {
  /**
   * Whether it isolates a box from the gateway's host, so that what runs in
   * the box reaches nothing of the host's but what the box is given. What
   * runs in a box of one that does not runs as the gateway's own user, which
   * may open its clients' socket and do everything there, so `fleet-gateway`
   * serves no TCP port with it.
   */
  readonly isolates: boolean;
  /**
   * The user a box's container starts its helper as, by its uid, before the
   * image's entrypoint, if it has one, runs it.
   */
  readonly helperUid: number;
  /** The volumes its boxes mount. */
  readonly volumes: VolumeDriver;
  /** Make a box's container, stopped. */
  create(spec: ContainerSpec): Promise<void>;
  /** Start a box's container, whose helper then dials the gateway. */
  start(id: string): Promise<void>;
  /**
   * Stop a box's container, which ends its helper and everything it ran, and
   * keeps what is in it.
   */
  stop(id: string): Promise<void>;
  /** Remove a box's container, running or not. */
  remove(id: string): Promise<void>;
  state(id: string): Promise<ContainerState>;
  /** Run a terminal in a box's container, which runs. */
  terminal(id: string, spec: TerminalSpec): Promise<DriverTerminal>;
  /** Where the boxes run. */
  platform(): Promise<BoxPlatform>;
  /** An image the backend lists, by the name it lists it by; none if none. */
  inspectImage(ref: string): Promise<ImageInfo | undefined>;
  /**
   * Run `script` with an image's `/bin/sh`, as root, in a container of its own,
   * removed after.
   */
  runInImage(id: string, script: string): Promise<InImage>;
  /**
   * Run the helper in an image as a box's container runs it, through the
   * image's entrypoint, given the helper's variables and fleet-protocol's
   * `HELPER_CHECK_VARIABLE`, in a container of its own, removed after: what it
   * printed, the entrypoint's too, or why it did not end well.
   */
  checkHelper(spec: HelperCheckSpec): Promise<InImage>;
  /**
   * End what the driver runs itself, for a driver whose containers cannot
   * outlive it; one whose containers do outlive it has none.
   */
  close?(): Promise<void>;
}
