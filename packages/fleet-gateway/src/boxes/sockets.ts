/**
 * The boxes' own sockets, on which a box's programs call its services. Each is
 * in a folder of its own in the gateway's home, which its box alone mounts. The
 * folder is made with the box and removed with it; the gateway's surface serves
 * the socket in it.
 * @module @sleepymug/fleet-gateway/boxes/sockets
 */

import {mkdir, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {BOX_SOCKET} from '@sleepymug/fleet-protocol/layout';

/** What serves each box's own socket: the gateway's HTTP/2 surface. */
export interface SocketServer {
  /** Serve box `id`'s socket at `path`, in a folder that is there. */
  open(id: string, path: string): Promise<void>;
  /** Stop serving box `id`'s socket. */
  close(id: string): Promise<void>;
}

/** The boxes' own sockets, each in a folder of its box's. */
export class BoxSockets {
  private server: SocketServer | undefined;

  /** @param dir - the folder of the boxes' folders. */
  constructor(private readonly dir: string) {}

  /** The folder of box `id`'s socket, which the box mounts. */
  folder(id: string): string {
    return join(this.dir, id);
  }

  /** Serve the sockets through `server`, or, with none, serve them no more. */
  serveBy(server: SocketServer | undefined): void {
    this.server = server;
  }

  /** Make a box's socket's folder, and serve its socket, if any is served. */
  async open(id: string): Promise<void> {
    const dir = this.folder(id);
    await mkdir(dir, {recursive: true, mode: 0o755});
    await this.server?.open(id, join(dir, BOX_SOCKET));
  }

  /** Stop serving a box's socket, and remove its folder. */
  async close(id: string): Promise<void> {
    await this.server?.close(id);
    await rm(this.folder(id), {recursive: true, force: true});
  }
}
