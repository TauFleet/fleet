/**
 * The web UI, `@sleepymug/fleet-web`, as built: files the gateway serves on its
 * TCP port, to anyone, since they hold nothing. What they show, their pages ask
 * the gateway's API for, as the user signed in.
 *
 * Every file is read as the gateway starts, so a request names one that is
 * there or none, and reads nothing.
 * @module @sleepymug/fleet-gateway/http/web
 */

import {readdir, readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {dirname, extname, join, relative, sep} from 'node:path';
import type {Request, Response} from '@sleepymug/fleet-protocol/net';
import {WEB_PATH} from '@sleepymug/fleet-protocol/wire';
import {messageOf} from '../util/error.ts';

/** The page every address of the UI's own is. */
const INDEX = 'index.html';

/** Where the files are that the page asks for, each there or not. */
const ASSETS = 'assets/';

const TYPES: Readonly<Record<string, string>> = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
};

/**
 * What its pages may do: load what the gateway serves, and call it. The
 * terminal writes its styles into the page. No other page frames them.
 */
const POLICY = [
  "default-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

const HEADERS = {
  'content-security-policy': POLICY,
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
} as const;

/** Where the UI is built, as installed beside the gateway. */
export function webDir(): string {
  const {resolve} = createRequire(import.meta.url);
  return join(dirname(resolve('@sleepymug/fleet-web/package.json')), 'dist');
}

/** The web UI's files, served. */
export class Web {
  private constructor(
    /** Each file's bytes, by its path from the UI's folder. */
    private readonly files: ReadonlyMap<string, Buffer>,
  ) {}

  /**
   * The UI built in `dir`; none of it, which the log says, if it is not built,
   * as in a checkout.
   */
  static async load(dir: string, log: (message: string) => void): Promise<Web> {
    try {
      return new Web(await filesIn(dir));
    } catch (error) {
      log(`the web UI is not served: ${messageOf(error)}`);
      return new Web(new Map());
    }
  }

  /** Whether there is a UI to serve. */
  get isThere(): boolean {
    return this.files.has(INDEX);
  }

  /** Answer `req`, if it asks for the UI, and say whether it did. */
  answer(req: Request, res: Response): boolean {
    const isRead = req.method === 'GET' || req.method === 'HEAD';
    const [path = ''] = (req.url ?? '').split('?');
    if (!isRead || !this.isThere) return false;
    if (path === '/' || `${path}/` === WEB_PATH) {
      res.writeHead(302, {location: WEB_PATH}).end();
      return true;
    }
    if (!path.startsWith(WEB_PATH)) return false;
    this.send(path.slice(WEB_PATH.length), req, res);
    return true;
  }

  /** Send the file at `path`, or, for a page's address, the page. */
  private send(path: string, req: Request, res: Response): void {
    const isFile = this.files.has(path) || path.startsWith(ASSETS);
    const name = isFile ? path : INDEX;
    const bytes = this.files.get(name);
    if (bytes === undefined) {
      res.writeHead(404, {'content-type': 'text/plain; charset=utf-8'});
      res.end(`fleet: nothing is at ${WEB_PATH}${path}\n`);
      return;
    }
    res.writeHead(200, {
      ...HEADERS,
      'content-type': TYPES[extname(name)] ?? 'application/octet-stream',
      'content-length': bytes.length,
      // Every other file is named by its content's hash.
      'cache-control':
        name === INDEX ? 'no-cache' : 'public, max-age=31536000, immutable',
    });
    if (req.method === 'HEAD') {
      res.end();
    } else {
      res.end(bytes);
    }
  }
}

/** The files in `dir`, and below it, by their paths from it. */
async function filesIn(dir: string): Promise<Map<string, Buffer>> {
  const entries = await readdir(dir, {recursive: true, withFileTypes: true});
  const files = entries.filter(entry => entry.isFile());
  const read = files.map(async ({parentPath, name}) => {
    const path = join(parentPath, name);
    const from = relative(dir, path).split(sep).join('/');
    return [from, await readFile(path)] as const;
  });
  return new Map(await Promise.all(read));
}
