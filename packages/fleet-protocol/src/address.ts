/**
 * Where a client reaches the gateway: its address, which is all a client
 * knows of it, and the token it says there, if the gateway asks for one. The
 * address is `$FLEET_ADDRESS`, or the client's config file's, or the default;
 * the token is `$FLEET_TOKEN` alone, never a file's. The gateway's home, where
 * it keeps its things, is the gateway's alone, and so is its config
 * (@sleepymug/fleet-gateway/gateway's `fleetHome`).
 * @module @sleepymug/fleet-protocol/address
 */

import {readFileSync} from 'node:fs';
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

/** The token a client says to the gateway, `$FLEET_TOKEN`, if any. */
export function gatewayToken(env: Env = process.env): string | undefined {
  const given = (env[GATEWAY_TOKEN_VARIABLE] ?? '').trim();
  return given === '' ? undefined : given;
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
 * is the user's home. A token is no file's: `$FLEET_TOKEN` says it.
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
    const config: {address?: string} = {};
    for (const [key, field] of Object.entries(value)) {
      if (key !== 'address') {
        throw new Error(
          key === 'token'
            ? "a token is no file's: $FLEET_TOKEN says it"
            : `${key} is no field of it: address is`,
        );
      }
      if (typeof field !== 'string' || field.trim() === '') {
        throw new Error("address is a socket's path or a URL");
      }
      config.address = isUrl(field)
        ? field
        : resolve(dirname(file), field.replace(/^~(?=$|\/)/u, homedir()));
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
