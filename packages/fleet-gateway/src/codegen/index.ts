/**
 * The gateway's code generation: a service's client, made from its schema
 * (./generate.ts) as the service is staged, and what it imports, the
 * clients' runtime, fleet-service-client, which the gateway stages into each
 * box from beside its own install.
 * @module @sleepymug/fleet-gateway/codegen
 */

import {createRequire} from 'node:module';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {locate} from '@sleepymug/fleet-protocol/pack';
import {CLIENT_RUNTIME} from './generate.ts';

export {
  CLIENT_RUNTIME,
  generateClient,
  SchemaError,
  type ClientPlace,
  type ClientSpec,
  type GeneratedClient,
} from './generate.ts';

/**
 * What a client imports, which the box needs beside it, with what it depends
 * on: fleet-service-client, at the version its code is made for.
 */
export const RUNTIME: readonly string[] = [CLIENT_RUNTIME];

/** The gateway's package, as installed: lib/codegen/ is two below it. */
const PACKAGE_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

/**
 * Who makes the clients, so that a client made by another is another: the
 * gateway's version, and fleet-service-client's.
 */
export const GENERATOR: string = (() => {
  const require = createRequire(import.meta.url);
  const own = require('../../package.json') as {version: string};
  const runtime = require(`${CLIENT_RUNTIME}/package.json`) as {
    version: string;
  };
  return `fleet ${own.version}, fleet-service-client ${runtime.version}`;
})();

/**
 * Where the runtime's packages are installed beside this one, for the gateway
 * to stage.
 */
export async function runtimeRoots(): Promise<string[]> {
  return await Promise.all(
    RUNTIME.map(async name => {
      const dir = await locate(PACKAGE_DIR, name);
      if (dir === undefined) {
        throw new Error(
          `fleet: ${name}, which the clients import, is not installed beside the gateway`,
        );
      }
      return dir;
    }),
  );
}
