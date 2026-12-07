/**
 * The gateway's config file, YAML, the gateway's alone, apart from its home,
 * which keeps its state, and from a client's config: where its home is, the
 * TCP port it serves, its image, its boxes' driver, and its authenticator.
 * The command line comes first, then the environment, then the file, then
 * the defaults.
 * @module @sleepymug/fleet-gateway/config
 */

import {readFile} from 'node:fs/promises';
import {homedir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {parse} from 'yaml';

type Env = Readonly<Record<string, string | undefined>>;

/** The variable that names the config file in place of the default. */
export const GATEWAY_CONFIG_VARIABLE = 'FLEET_GATEWAY_CONFIG';

/** What the config file says; what it leaves out is decided as without it. */
export interface GatewayConfig {
  /** Its home, absolute, unless `$FLEET_HOME` names one. */
  readonly home?: string;
  /** A TCP port its clients reach it on too, `http://` or `https://`. */
  readonly listen?: string;
  /** An `https://` port's certificate and key, PEM, each a file's path. */
  readonly tls?: {readonly cert: string; readonly key: string};
  /** Its own image, as Docker names it. */
  readonly image?: string;
  /** Where its boxes are. */
  readonly driver?: 'docker' | 'local';
  /** Its authenticator: `file`, or `file:<path>`, the path absolute. */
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
 * Read the config file at `file`: none there, or an empty one, says nothing.
 * A path in it is relative to its folder, and a leading `~` is the user's
 * home.
 * @throws when it is not one, saying where and why.
 */
export async function loadGatewayConfig(file: string): Promise<GatewayConfig> {
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw new Error(`fleet: the config ${file}: ${messageOf(error)}`);
  }
  try {
    return configOf(parse(text) ?? {}, dirname(file));
  } catch (error) {
    throw new Error(`fleet: the config ${file}: ${messageOf(error)}`);
  }
}

const FIELDS = ['home', 'listen', 'tls', 'image', 'driver', 'auth'];

function configOf(value: unknown, dir: string): GatewayConfig {
  const top = fields(value, 'it', FIELDS);
  const path = (field: unknown, what: string): string =>
    resolve(dir, text(field, what).replace(/^~(?=$|\/)/u, homedir()));
  const config: {-readonly [K in keyof GatewayConfig]: GatewayConfig[K]} = {};
  if (top.home !== undefined) config.home = path(top.home, 'home');
  if (top.listen !== undefined) {
    const listen = text(top.listen, 'listen');
    if (!/^https?:\/\//u.test(listen)) {
      throw new Error(
        `listen is http://host:port or https://host:port, not ${listen}`,
      );
    }
    config.listen = listen;
  }
  if (top.tls !== undefined) {
    const tls = fields(top.tls, 'tls', ['cert', 'key']);
    config.tls = {
      cert: path(tls.cert, 'tls.cert'),
      key: path(tls.key, 'tls.key'),
    };
  }
  if (top.image !== undefined) config.image = text(top.image, 'image');
  if (top.driver !== undefined) {
    if (top.driver !== 'docker' && top.driver !== 'local') {
      throw new Error('driver is docker or local');
    }
    config.driver = top.driver;
  }
  if (top.auth !== undefined) {
    const auth = text(top.auth, 'auth');
    if (auth === 'file') {
      config.auth = auth;
    } else if (auth.startsWith('file:') && auth.length > 'file:'.length) {
      config.auth = `file:${path(auth.slice('file:'.length), 'auth')}`;
    } else {
      throw new Error(`auth is file, or file:<path>, not ${auth}`);
    }
  }
  return config;
}

/** `value`'s fields, each of `known`, as a mapping must have them. */
function fields(
  value: unknown,
  what: string,
  known: readonly string[],
): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`${what} is no mapping`);
  }
  for (const key of Object.keys(value)) {
    if (!known.includes(key)) {
      throw new Error(`${key} is no field of ${what}: ${known.join(', ')} are`);
    }
  }
  return value as Record<string, unknown>;
}

function text(value: unknown, what: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`${what} is a string, not empty`);
  }
  return value;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
