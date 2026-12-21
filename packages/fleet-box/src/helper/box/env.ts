/**
 * The environment of each program the helper runs: the box's, its
 * services' with it, as the container has it, less what is the helper's
 * own; the box's services' commands first on its PATH, and the box's own
 * socket named as the gateway's address; then what the call adds, and less
 * what it removes.
 * @module @sleepymug/fleet-box/helper/box/env
 */

import {
  ADDRESS_VARIABLE,
  GATEWAY_VARIABLE,
  ROOT_VARIABLE,
  TOKEN_VARIABLE,
  type BoxLayout,
} from '@sleepymug/fleet-protocol/layout';

/** A process's environment, as `process.env` has it. */
export type Environment = Readonly<Record<string, string | undefined>>;

/** What every program starts with: `base`, the helper's own, as the box's. */
export function boxEnvironment(
  base: Environment,
  layout: BoxLayout,
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(base)) {
    if (value !== undefined) env[key] = value;
  }
  // The helper's alone: a program reaches the gateway through the box's own
  // socket.
  delete env[GATEWAY_VARIABLE];
  delete env[TOKEN_VARIABLE];
  delete env[ROOT_VARIABLE];
  env.PATH = withFirst(env.PATH, layout.bin);
  env[ADDRESS_VARIABLE] = layout.socket;
  return env;
}

/**
 * A program's environment: the box's, with `add`, the services' commands still
 * first on its PATH.
 */
export function programEnvironment(
  box: Readonly<Record<string, string>>,
  add: Readonly<Record<string, string>>,
  layout: BoxLayout,
): Record<string, string> {
  const env = {...box, ...add};
  env.PATH = withFirst(env.PATH, layout.bin);
  return env;
}

/** `path` with `first` first, once. */
function withFirst(path: string | undefined, first: string): string {
  return [
    first,
    ...(path ?? '')
      .split(':')
      .filter(folder => folder !== '' && folder !== first),
  ].join(':');
}
