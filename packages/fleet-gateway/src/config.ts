/**
 * The gateway's config, as its command (./main.ts) is given it, in layers:
 * the command line first, then the environment, `$FLEET_HOME`, then its
 * config file, YAML, the gateway's alone, apart from its home, which keeps
 * its state, and from a client's config, then the defaults. Each layer is
 * read into what a layer says, a {@link ConfigLayer}, each value by the one
 * reader of its kind, and checked there; the first layer that says a thing
 * has it. A TCP port and its certificate are one thing, said in one layer.
 * Its models' custom providers, lanes, retries and the silence a response is
 * given up after are said in its config file alone.
 * @module @sleepymug/fleet-gateway/config
 */

import {readFile} from 'node:fs/promises';
import {homedir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {DEFAULT_IMAGE} from '@sleepymug/fleet-protocol/layout';
import {endpointOf, type Endpoint} from '@sleepymug/fleet-protocol/net';
import {parse} from 'yaml';
import {fleetHome} from './home.ts';
import {readProviders, type ProviderConfig} from './models/providers.ts';
import {readMs, readRetry, type RetryPolicy} from './models/retries.ts';
import {messageOf} from './util/error.ts';
import {fields, text} from './util/shape.ts';
import type {Writable} from './util/writable.ts';

type Env = Readonly<Record<string, string | undefined>>;

/** The variable that names the config file in place of the default. */
export const GATEWAY_CONFIG_VARIABLE = 'FLEET_GATEWAY_CONFIG';

/** Where its boxes are: in Docker's containers, or in folders here. */
export type DriverName = 'docker' | 'local';

/** A TCP port its clients reach it on too. */
export interface Listen {
  /** `http://host:port`, or `https://host:port`. */
  readonly address: string;
  /** The host the address names. */
  readonly host: string;
  /** An `https://` port's certificate and key, PEM, each a file's path. */
  readonly tls?: {readonly cert: string; readonly key: string};
}

/**
 * Its authenticator: the file of users, at `path`, absolute, or, without it,
 * `users.json` in its home.
 */
export interface AuthSpec {
  readonly kind: 'file';
  readonly path?: string;
}

/** What a layer of the config says; what it leaves out, the next one says. */
export interface ConfigLayer {
  /** Its home, absolute. */
  readonly home?: string;
  readonly listen?: Listen;
  /** Its own image, as Docker names it. */
  readonly image?: string;
  readonly driver?: DriverName;
  readonly auth?: AuthSpec;
  /**
   * How many calls of its models run at once, at most, of every user; any
   * number without it.
   */
  readonly lanes?: number;
  /** How a call of its models is tried again; the default policy without it. */
  readonly retry?: RetryPolicy;
  /**
   * How long, in ms, a model's response falls silent before it is given up;
   * the default without it.
   */
  readonly stallMs?: number;
  /**
   * Its models' providers, by name, as pi's `models.json` has them: custom
   * ones, beside pi-ai's own, and overrides of the models of pi-ai's own.
   */
  readonly providers?: Readonly<Record<string, ProviderConfig>>;
}

/** The config, its layers merged, the defaults saying what none does. */
export interface GatewayConfig {
  readonly home: string;
  readonly listen?: Listen;
  readonly image: string;
  readonly driver: DriverName;
  readonly auth: Required<AuthSpec>;
  readonly lanes?: number;
  readonly retry?: RetryPolicy;
  readonly stallMs?: number;
  readonly providers: Readonly<Record<string, ProviderConfig>>;
}

/** The command line's options a layer is read from, as parsed. */
export interface CommandLine {
  readonly listen?: string;
  readonly 'tls-cert'?: string;
  readonly 'tls-key'?: string;
  readonly image?: string;
  readonly driver?: string;
  readonly auth?: string;
}

/**
 * Where the config file is: `$FLEET_GATEWAY_CONFIG`, or
 * `fleet-gateway/config.yaml` in `$XDG_CONFIG_HOME`, or in `~/.config`.
 */
export function gatewayConfigFile(env: Env = process.env): string {
  const named = (env[GATEWAY_CONFIG_VARIABLE] ?? '').trim();
  if (named !== '') return resolve(named);
  const base = (env.XDG_CONFIG_HOME ?? '').trim();
  return join(
    base === '' ? join(homedir(), '.config') : base,
    'fleet-gateway',
    'config.yaml',
  );
}

/**
 * The config the command line's layer, `commandLine`, the environment's and
 * the config file's say, merged: the file `file`, or the default one.
 * @throws when the file is not one, saying where and why.
 */
export async function gatewayConfig(
  commandLine: ConfigLayer,
  file: string | undefined,
  env: Env = process.env,
): Promise<GatewayConfig> {
  return mergeConfig([
    commandLine,
    environmentLayer(env),
    await loadGatewayConfig(
      file === undefined ? gatewayConfigFile(env) : resolve(file),
    ),
  ]);
}

/**
 * The layers, the first first, merged: each thing as the first that says it
 * says it, the defaults saying what none does. The users' file is
 * `users.json` in the home unless one names another.
 */
export function mergeConfig(layers: readonly ConfigLayer[]): GatewayConfig {
  const first = <K extends keyof ConfigLayer>(key: K): ConfigLayer[K] =>
    layers.find(layer => layer[key] !== undefined)?.[key];
  const home = first('home') ?? fleetHome({});
  const listen = first('listen');
  const lanes = first('lanes');
  const retry = first('retry');
  const stallMs = first('stallMs');
  const config: Writable<GatewayConfig> = {
    home,
    image: first('image') ?? DEFAULT_IMAGE,
    driver: first('driver') ?? 'docker',
    auth: {kind: 'file', path: first('auth')?.path ?? join(home, 'users.json')},
    providers: first('providers') ?? {},
  };
  if (listen !== undefined) config.listen = listen;
  if (lanes !== undefined) config.lanes = lanes;
  if (retry !== undefined) config.retry = retry;
  if (stallMs !== undefined) config.stallMs = stallMs;
  return config;
}

/**
 * What the command line says, its paths relative to `cwd`.
 * @throws when an option's value is not one, saying which and why.
 */
export function commandLineLayer(
  values: CommandLine,
  cwd: string = process.cwd(),
): ConfigLayer {
  const cert = values['tls-cert'];
  const key = values['tls-key'];
  if ((cert === undefined) !== (key === undefined)) {
    throw new Error('--tls-cert and --tls-key go together');
  }
  return layerOf(
    {
      listen: values.listen,
      tls: cert === undefined ? undefined : {cert, key},
      image: values.image,
      driver: values.driver,
      auth: values.auth,
    },
    {
      listen: '--listen',
      tls: '--tls-cert and --tls-key',
      cert: '--tls-cert',
      key: '--tls-key',
      image: '--image',
      driver: '--driver',
      auth: '--auth',
    },
    cwd,
  );
}

/** What the environment says: the home, `$FLEET_HOME`. */
export function environmentLayer(env: Env = process.env): ConfigLayer {
  const home = (env.FLEET_HOME ?? '').trim();
  return home === '' ? {} : {home: resolve(home)};
}

/**
 * Read the config file at `file`: none there, or an empty one, says nothing.
 * A path in it is relative to its folder, and a leading `~` is the user's
 * home.
 * @throws when it is not one, saying where and why.
 */
export async function loadGatewayConfig(file: string): Promise<ConfigLayer> {
  let source: string;
  try {
    source = await readFile(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw new Error(`fleet: the config ${file}: ${messageOf(error)}`);
  }
  try {
    return fileLayer(source, dirname(file));
  } catch (error) {
    throw new Error(`fleet: the config ${file}: ${messageOf(error)}`);
  }
}

/** What a config file in `dir` says, `source`. */
function fileLayer(source: string, dir: string): ConfigLayer {
  const top = fields(parse(source) ?? {}, 'it', FIELDS);
  const tls =
    top.tls === undefined ? undefined : fields(top.tls, 'tls', ['cert', 'key']);
  const layer = layerOf({...top, tls}, FILE_NAMES, dir);
  if (top.lanes !== undefined) layer.lanes = lanesOf(top.lanes);
  if (top.retry !== undefined) layer.retry = readRetry(top.retry, 'retry');
  if (top.stallMs !== undefined) {
    layer.stallMs = readMs(top.stallMs, 'stallMs');
  }
  if (top.providers !== undefined) {
    layer.providers = readProviders(top.providers, 'providers');
  }
  return layer;
}

const FIELDS = [
  'home',
  'listen',
  'tls',
  'image',
  'driver',
  'auth',
  'lanes',
  'retry',
  'stallMs',
  'providers',
];

/** The lanes `value` says: a whole number, at least 1. */
function lanesOf(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    throw new Error('lanes is a whole number, at least 1');
  }
  return value;
}

/** What a layer says of its options, unread: each as its source has it. */
interface Unread {
  home?: unknown;
  listen?: unknown;
  tls?: {cert?: unknown; key?: unknown} | undefined;
  image?: unknown;
  driver?: unknown;
  auth?: unknown;
}

/**
 * What a layer's source calls each thing, said in what it is told; the home
 * is the config file's alone.
 */
type Names = Readonly<
  Record<Exclude<keyof Unread, 'home'> | 'cert' | 'key', string>
>;

const FILE_NAMES: Names = {
  listen: 'listen',
  tls: 'tls',
  cert: 'tls.cert',
  key: 'tls.key',
  image: 'image',
  driver: 'driver',
  auth: 'auth',
};

/** Read a layer, each thing by its reader, its paths relative to `dir`. */
function layerOf(
  unread: Unread,
  names: Names,
  dir: string,
): Writable<ConfigLayer> {
  const layer: Writable<ConfigLayer> = {};
  if (unread.home !== undefined) layer.home = pathOf(unread.home, 'home', dir);
  if (unread.listen !== undefined) {
    const address = text(unread.listen, names.listen);
    layer.listen = listenOf(address, tlsOf(unread.tls, names, dir), names);
  } else if (unread.tls !== undefined) {
    throw new Error(
      `a certificate, ${names.tls}, is for an https:// ${names.listen} beside it`,
    );
  }
  if (unread.image !== undefined) {
    layer.image = text(unread.image, names.image);
  }
  if (unread.driver !== undefined) {
    layer.driver = driverOf(unread.driver, names.driver);
  }
  if (unread.auth !== undefined) {
    layer.auth = authOf(unread.auth, names.auth, dir);
  }
  return layer;
}

/** The path `value` says, relative to `dir`, a leading `~` the user's home. */
function pathOf(value: unknown, what: string, dir: string): string {
  return resolve(dir, text(value, what).replace(/^~(?=$|\/)/u, homedir()));
}

/** The certificate and key `tls` says, if it says them. */
function tlsOf(tls: Unread['tls'], names: Names, dir: string): Listen['tls'] {
  if (tls === undefined) return undefined;
  const cert = pathOf(tls.cert, names.cert, dir);
  const key = pathOf(tls.key, names.key, dir);
  return {cert, key};
}

function driverOf(value: unknown, what: string): DriverName {
  if (value !== 'docker' && value !== 'local') {
    throw new Error(`${what} is docker or local`);
  }
  return value;
}

/** The authenticator `value` says, `file`, or `file:<path>`. */
function authOf(value: unknown, what: string, dir: string): AuthSpec {
  const auth = text(value, what);
  if (auth === 'file') return {kind: 'file'};
  const path = auth.startsWith('file:') ? auth.slice('file:'.length) : '';
  if (path === '') {
    throw new Error(`${what} is file, or file:<path>, not ${auth}`);
  }
  return {kind: 'file', path: pathOf(path, what, dir)};
}

/** The TCP port `address` names, with its certificate, `tls`, if it has one. */
function listenOf(address: string, tls: Listen['tls'], names: Names): Listen {
  const endpoint = endpointIn(address);
  if (endpoint?.kind !== 'tcp') {
    throw new Error(
      `${names.listen} is http://host:port or https://host:port, not ${address}`,
    );
  }
  if (endpoint.tls !== (tls !== undefined)) {
    throw new Error(
      `an https:// ${names.listen} takes a certificate and its key, ${names.tls}, an http:// one neither`,
    );
  }
  const {host} = endpoint;
  return tls === undefined ? {address, host} : {address, host, tls};
}

/** The endpoint `address` names, if it names one. */
function endpointIn(address: string): Endpoint | undefined {
  try {
    return endpointOf(address);
  } catch {
    return undefined;
  }
}
