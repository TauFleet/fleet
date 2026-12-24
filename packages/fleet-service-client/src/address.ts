/**
 * Where a client reaches the gateway: its address, which is all a client
 * knows of it, and the token it says there, if the gateway asks for one, the
 * two from one place, so that a token goes to the address it was given with
 * alone: `$FLEET_ADDRESS`, with `$FLEET_TOKEN`; else, in a box, the box's own
 * socket, which says the box, with no token; else the client's config
 * file's. A program in a box and one outside reach the gateway alike, each
 * at its address. The gateway's home, where it keeps its things, is the
 * gateway's alone, and so is its config (@sleepymug/fleet-gateway/gateway's
 * `fleetHome`).
 * @module @sleepymug/fleet-service-client/address
 */

import {existsSync, readFileSync, statSync} from 'node:fs';
import {chmod, mkdir, rename, writeFile} from 'node:fs/promises';
import {homedir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {ADDRESS_VARIABLE, BOX_LAYOUT} from '@sleepymug/fleet-protocol/layout';
import {endpointOf} from '@sleepymug/fleet-protocol/net';
import {parse, stringify} from 'yaml';

type Env = Readonly<Record<string, string | undefined>>;

/**
 * The variable that names the gateway's address in place of the default, as
 * the helper names the box's own socket for every program in a box.
 */
export {ADDRESS_VARIABLE};

/** The variable that holds the token a client says to the gateway. */
export const GATEWAY_TOKEN_VARIABLE = 'FLEET_TOKEN';

/** The variable that names the client's config file in place of the default. */
export const CONFIG_VARIABLE = 'FLEET_CONFIG';

/** What the client's config file says; what it leaves out is the default. */
export interface ClientConfig {
  /** The gateway's address, a socket's path, absolute, or a URL. */
  readonly address?: string;
  /** The token said to the gateway, a user's. */
  readonly token?: string;
}

/** Where a client reaches the gateway, and the token it says there. */
export interface GatewayAddress {
  /**
   * A socket's path, absolute, or a URL, `http://host:port` or
   * `https://host:port`.
   */
  address: string;
  /** The token said there, a user's, which every call says; none unknown. */
  token?: string;
}

/**
 * The gateway's address, and the token said there, as one: `$FLEET_ADDRESS`, a
 * socket's path or a URL, with `$FLEET_TOKEN`, or none, no file read, as the
 * helper names the box's own socket for every program in a box; else, in a
 * box, its own socket, `/run/fleet/box/fleet.sock`, with no token; else the
 * client's config file's `address`, or `~/.fleet/fleet.sock`, the clients'
 * socket of a gateway in its default home, with `$FLEET_TOKEN`, in place of
 * the file's `token`, or the file's, or none.
 * @throws when the config file is not one, or an address no address.
 */
export function gatewayAddress(env: Env = process.env): GatewayAddress {
  const named = (env[GATEWAY_TOKEN_VARIABLE] ?? '').trim();
  const given = (env[ADDRESS_VARIABLE] ?? '').trim();
  if (given !== '') {
    const address = addressOf(given, process.cwd());
    return named === '' ? {address} : {address, token: named};
  }
  if (existsSync(BOX_LAYOUT.socket)) return {address: BOX_LAYOUT.socket};
  const config = loadClientConfig(clientConfigFile(env));
  const token = named === '' ? config.token : named;
  const address = config.address ?? join(homedir(), '.fleet', 'fleet.sock');
  return token === undefined ? {address} : {address, token};
}

/**
 * Where the client's config file is: `$FLEET_CONFIG`, or `fleet/config.yaml`
 * in `$XDG_CONFIG_HOME`, or in `~/.config`.
 */
export function clientConfigFile(env: Env = process.env): string {
  const named = (env[CONFIG_VARIABLE] ?? '').trim();
  if (named !== '') return resolve(named);
  const base = (env.XDG_CONFIG_HOME ?? '').trim();
  return join(
    base === '' ? join(homedir(), '.config') : base,
    'fleet',
    'config.yaml',
  );
}

/**
 * Read the client's config file, YAML: none there, or an empty one, says
 * nothing. A socket's path in it is relative to its folder, and a leading `~`
 * is the user's home. One that holds a token is its owner's alone, as a
 * private key is, or it fails.
 * @throws when it is not one, saying where and why.
 */
export function loadClientConfig(file: string): ClientConfig {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw new Error(`fleet: the config ${file}: ${messageOf(error)}`);
  }
  try {
    const config = configOf(text, dirname(file));
    if (config.token !== undefined && (statSync(file).mode & 0o077) !== 0) {
      throw new Error(
        "it holds a token, and others may read it: make it its owner's alone, chmod 600",
      );
    }
    return config;
  } catch (error) {
    throw new Error(`fleet: the config ${file}: ${messageOf(error)}`);
  }
}

/** What `text`, a config file's in the folder `dir`, says. */
function configOf(text: string, dir: string): ClientConfig {
  const value: unknown = parse(text) ?? {};
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('it is no mapping');
  }
  const config: {address?: string; token?: string} = {};
  for (const [key, field] of Object.entries(value)) {
    if (key !== 'address' && key !== 'token') {
      throw new Error(`${key} is no field of it: address and token are`);
    }
    if (typeof field !== 'string' || field.trim() === '') {
      throw new Error(`${key} is a string, not empty`);
    }
    const said = field.trim();
    config[key] = key === 'token' ? said : addressOf(fromHome(said), dir);
  }
  return config;
}

/** `path` with a leading `~` as the user's home. */
function fromHome(path: string): string {
  return path.replace(/^~(?=$|\/)/u, homedir());
}

/**
 * Write the client's config file at `file`, saying `address` and `token`, in
 * place of what it said: its owner's alone, mode 0600, its folders made 0700,
 * the file whole or not at all.
 */
export async function writeClientConfig(
  file: string,
  config: {readonly address: string; readonly token: string},
): Promise<void> {
  await mkdir(dirname(file), {recursive: true, mode: 0o700});
  const next = `${file}.new`;
  await writeFile(
    next,
    stringify({address: config.address, token: config.token}),
    {mode: 0o600},
  );
  await chmod(next, 0o600);
  await rename(next, file);
}

/** `address` as a client dials it: a URL as it is, a path from `dir`. */
function addressOf(address: string, dir: string): string {
  return endpointOf(address).kind === 'unix' ? resolve(dir, address) : address;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
