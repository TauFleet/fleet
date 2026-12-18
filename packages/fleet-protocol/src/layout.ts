/**
 * Where fleet's things lie in a box, which the gateway, the helper and the
 * programs in the box agree on. The gateway copies the helper into each box
 * at {@link HELPER_DIR} as it makes it, the image's own Node running it;
 * what the box's services bring, the gateway installs at `/fleet` as the
 * box first starts; and it serves the box's programs on the box's own
 * socket, in a folder the box alone mounts, their address of the gateway. A
 * layout may be rooted elsewhere, as a test runs a helper outside a
 * container.
 * @module @sleepymug/fleet-protocol/layout
 */

import {posix} from 'node:path';

/**
 * fleet-box, the helper's package, in a box, as it would be packed, with what
 * it depends on.
 */
export const HELPER_DIR = '/opt/fleet';

/** The helper, fleet-box's lib/helper/main.js. */
export const HELPER_ENTRY: string = `${HELPER_DIR}/lib/helper/main.js`;

/**
 * The image a box runs unless told otherwise: the gateway's own, admitted as
 * `default`, which Docker must have pulled.
 */
export const DEFAULT_IMAGE = 'node:26.9.0-trixie';

/** The name of the gateway's own image, {@link DEFAULT_IMAGE} unless told. */
export const DEFAULT_IMAGE_NAME = 'default';

/** The scope of the services' clients' packages: `@fleet/<name>`. */
export const CLIENT_SCOPE = '@fleet';

/** The helper's environment: the socket of the gateway it dials. */
export const GATEWAY_VARIABLE = 'FLEET_GATEWAY';

/**
 * The helper's environment: the token of the box it serves, by which the
 * gateway knows its calls are the box's.
 */
export const TOKEN_VARIABLE = 'FLEET_BOX_TOKEN';

/**
 * The helper's environment: where the layout is rooted, `/` without it, as
 * outside a container.
 */
export const ROOT_VARIABLE = 'FLEET_BOX_ROOT';

/**
 * The helper's environment in the compatibility check alone, which runs it
 * as a box would: the helper says, in one line of {@link HELPER_CHECK_MARK}
 * and a {@link HelperCheckReport}'s JSON, what it runs as, and exits,
 * dialing nothing.
 */
export const HELPER_CHECK_VARIABLE = 'FLEET_HELPER_CHECK';

/** What begins the line of the helper's check, whatever else is printed. */
export const HELPER_CHECK_MARK = 'fleet-helper-check';

/** What the helper says of itself in the compatibility check. */
export interface HelperCheckReport {
  /** The user it runs as, by its uid. */
  uid: number;
  /** Whether it was given {@link GATEWAY_VARIABLE}. */
  gateway: boolean;
  /** Whether it was given {@link TOKEN_VARIABLE}. */
  token: boolean;
}

/**
 * Where a client reaches the gateway, a socket's path or a URL: in a box,
 * every process's environment, the box's own socket, {@link
 * BoxLayout.socket}.
 */
export const ADDRESS_VARIABLE = 'FLEET_ADDRESS';

/** The box's own socket in its folder, {@link BoxLayout.boxDir}. */
export const BOX_SOCKET = 'fleet.sock';

/** Where things are in a box. */
export interface BoxLayout {
  /** What the box's services bring, which the gateway installs: `/fleet`. */
  readonly fleet: string;
  /**
   * The services' commands, first on the PATH of every process: `/fleet/bin`.
   */
  readonly bin: string;
  /** Each service's own package, by its name: `/fleet/services/<name>`. */
  readonly services: string;
  /**
   * The services' clients, `@fleet/<name>`, or each package that is its
   * service's client, by its name, and what they import:
   * `/fleet/node_modules`.
   */
  readonly modules: string;
  /** What the box has, and how a program uses it: `/fleet/README.md`. */
  readonly readme: string;
  /**
   * Where the box's programs go, which the helper makes, and an install keeps:
   * `/fleet/programs`.
   */
  readonly programs: string;
  /**
   * The folder of the box's own socket, which the gateway serves, mounted in
   * the box alone: `/run/fleet/box`.
   */
  readonly boxDir: string;
  /**
   * The box's own socket, the gateway's, which knows the box by it: its
   * programs' address of the gateway, on which they reach every service the
   * box has, and, for a box made with the gateway's own service `fleet`, the
   * gateway's API: `/run/fleet/box/fleet.sock`.
   */
  readonly socket: string;
  /**
   * The folder of the gateway's socket for the helpers, mounted in every box,
   * which the helper dials: `/run/fleet/gateway`.
   */
  readonly gatewayDir: string;
}

/** The layout, rooted at `root`. */
export function boxLayout(root = '/'): BoxLayout {
  const at = (path: string): string => posix.join(root, path);
  return {
    fleet: at('/fleet'),
    bin: at('/fleet/bin'),
    services: at('/fleet/services'),
    modules: at('/fleet/node_modules'),
    readme: at('/fleet/README.md'),
    programs: at('/fleet/programs'),
    boxDir: at('/run/fleet/box'),
    socket: at(`/run/fleet/box/${BOX_SOCKET}`),
    gatewayDir: at('/run/fleet/gateway'),
  };
}

/** The box's own layout. */
export const BOX_LAYOUT: BoxLayout = boxLayout();

/** The gateway's socket in its folder, {@link BoxLayout.gatewayDir}. */
export const GATEWAY_SOCKET = 'gateway.sock';

/** The package name of a service's client. */
export function clientPackage(service: string): string {
  return `${CLIENT_SCOPE}/${service}`;
}

/**
 * Where things are in what the gateway installs at {@link BoxLayout.fleet},
 * relative to it: the tree it composes for a box's services.
 */
export const TREE = {
  bin: 'bin',
  services: 'services',
  modules: 'node_modules',
  readme: 'README.md',
} as const;
