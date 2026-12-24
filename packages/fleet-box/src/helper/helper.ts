/**
 * The helper, fleet's process in a box, put together from what it is
 * given: it dials the gateway, opens a tunnel saying the box's token, by
 * which the gateway knows the box, and serves the box's API over it, `Box`,
 * its processes and files, and `Provision`, which the gateway
 * asks as the box starts; it opens the tunnel
 * again whenever it is lost, as when the gateway restarts. The box's
 * programs reach its services on the box's own socket, which the gateway
 * serves, never through the helper. It ends what it started as it closes.
 * @module @sleepymug/fleet-box/helper
 */

import {createServer} from 'node:http2';
import type {ConnectRouter} from '@connectrpc/connect';
import {connectNodeAdapter} from '@connectrpc/connect-node';
import {
  Box,
  Provision as ProvisionService,
} from '@sleepymug/fleet-protocol/box';
import {BOX_LAYOUT, type BoxLayout} from '@sleepymug/fleet-protocol/layout';
import {
  bearer,
  HEADERS,
  HELPER_PROTOCOL,
  TUNNEL_PATH,
  TUNNEL_PROTOCOL,
} from '@sleepymug/fleet-protocol/wire';
import {keepTunnel, openTunnel} from '@sleepymug/fleet-protocol/net';
import {boxEnvironment, type Environment} from './box/env.ts';
import * as files from './box/files.ts';
import {Processes} from './box/processes.ts';
import {Provision} from './provision.ts';

/** What a helper is built on. */
export interface HelperOptions {
  /** The gateway's socket, which the helper dials. */
  gateway: string;
  /**
   * The box's token, which the helper says on its tunnel, by which the gateway
   * knows the box.
   */
  token: string;
  /**
   * Where things are in the box: the box's own layout unless a test roots it
   * elsewhere.
   */
  layout?: BoxLayout;
  /**
   * The helper's environment, the box's, with its services': every program's,
   * less the helper's own.
   */
  env?: Environment;
  /** Told what goes wrong outside a call. */
  log?: (message: string) => void;
}

/** A helper started, serving until it is closed. */
export interface Helper {
  /** End what the helper started, and close its tunnel. */
  close(): Promise<void>;
}

/** Start a helper, and settle once its tunnel to the gateway first opens. */
export async function startHelper({
  gateway,
  token,
  layout = BOX_LAYOUT,
  env = process.env,
  log = () => {},
}: HelperOptions): Promise<Helper> {
  const boxEnv = boxEnvironment(env, layout);
  const processes = new Processes(boxEnv, layout);
  const provision = new Provision(layout);
  const routes = (router: ConnectRouter): void => {
    serveBox(router, processes);
    router.service(ProvisionService, {
      install: requests => provision.install(requests),
    });
  };
  const server = createServer(connectNodeAdapter({routes}));
  // A connection of the tunnel that breaks its protocol is the gateway's to
  // open again.
  server.on('sessionError', () => {});
  const tunnel = keepTunnel({
    log,
    open: () =>
      openTunnel({
        address: gateway,
        path: TUNNEL_PATH,
        protocol: TUNNEL_PROTOCOL,
        headers: {
          [HEADERS.tunnel]: 'box',
          authorization: bearer(token),
          [HEADERS.helperProtocol]: String(HELPER_PROTOCOL),
        },
        server,
      }),
  });
  await tunnel.opened;
  let closing: Promise<void> | undefined;
  return {
    close: () => {
      closing ??= (async () => {
        await processes.close().catch(() => {});
        tunnel.close();
        server.close();
      })();
      return closing;
    },
  };
}

/** Serve the box's API, `Box`: its processes, and its files. */
function serveBox(router: ConnectRouter, processes: Processes): void {
  router.service(Box, {
    exec: req => processes.exec(req),
    spawn: (requests, ctx) => processes.spawn(requests, ctx),
    which: req => processes.which(req),
    stat: req => files.statOf(req),
    resolve: req => files.resolvePath(req),
    watch: (req, ctx) => files.watch(req, ctx.signal),
    listDir: req => files.listDir(req),
    readFile: req => files.readFile(req),
    writeFile: requests => files.writeFile(requests),
    makeDir: req => files.makeDir(req),
    remove: req => files.remove(req),
    rename: req => files.move(req),
    put: requests => files.put(requests),
    get: req => files.get(req),
  });
}
