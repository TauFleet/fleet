/**
 * Where a client reaches the gateway: its address, which is all a client
 * knows of it, and the token it says there, if the gateway asks for one: each
 * `$FLEET_ADDRESS` or `$FLEET_TOKEN`, else the client's config file's. The
 * gateway's home, where it keeps its things, is the gateway's alone, and so
 * is its config (@sleepymug/fleet-gateway/gateway's `fleetHome`).
 * @module @sleepymug/fleet-protocol/address
 */

import {readFileSync, statSync} from 'node:fs';
import {homedir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {parse} from 'yaml';

type Env = Readonly<Record<string, string | undefined>>;

/** The variable that names the gateway's address in place of the default. */
export const ADDRESS_VARIABLE = 'FLEET_ADDRESS';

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

/**
 * The gateway's address: `$FLEET_ADDRESS`, a socket's path or a URL,
 * `http://host:port` or `https://host:port`; or the client's config file's
 * `address`; or `~/.fleet/fleet.sock`, the clients' socket of a gateway in its
 * default home.
 * @throws when the config file is not one.
 */
export function gatewayAddress(env: Env = process.env): string {
  const given = (env[ADDRESS_VARIABLE] ?? '').trim();
  if (given !== '') return isUrl(given) ? given : resolve(given);
  return (
    loadClientConfig(clientConfigFile(env)).address ??
    join(homedir(), '.fleet', 'fleet.sock')
  );
}

/**
 * The token a client says to the gateway: `$FLEET_TOKEN`, or the client's
 * config file's `token`; none without either.
 * @throws when the config file is not one.
 */
export function gatewayToken(env: Env = process.env): string | undefined {
  const given = (env[GATEWAY_TOKEN_VARIABLE] ?? '').trim();
  if (given !== '') return given;
  return loadClientConfig(clientConfigFile(env)).token;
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
      if (key === 'token') {
        config.token = field.trim();
      } else {
        config.address = isUrl(field)
          ? field
          : resolve(dirname(file), field.replace(/^~(?=$|\/)/u, homedir()));
      }
    }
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

function isUrl(address: string): boolean {
  return /^https?:\/\//u.test(address);
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
