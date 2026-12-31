/**
 * The Docker CLI, run for what the gateway asks of Docker: its boxes'
 * containers (./docker.ts) and their volumes (../volumes/docker.ts).
 * @module @sleepymug/fleet-gateway/boxes/docker-cli
 */

import {execFile, spawn} from 'node:child_process';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';

/** The Docker CLI. */
export class DockerCli {
  /** @param command - the CLI's program. */
  constructor(readonly command = 'docker') {}

  /**
   * Run it with `args`, and with `env` added to its environment.
   * @returns what it wrote to stdout, trimmed.
   */
  run(args: string[], env: Record<string, string> = {}): Promise<string> {
    return new Promise((resolve, reject) => {
      execFile(
        this.command,
        args,
        {env: {...process.env, ...env}},
        (error, stdout, stderr) => {
          if (error === null) {
            resolve(stdout.trim());
          } else {
            reject(
              new Error(
                `fleet: docker ${args[0]} failed: ${stderr.trim() || error.message}`,
                {cause: error},
              ),
            );
          }
        },
      );
    });
  }

  /** Run it with `args`, `input` its stdin. */
  async feed(args: string[], input: AsyncIterable<Uint8Array>): Promise<void> {
    const child = spawn(this.command, args, {
      stdio: ['pipe', 'ignore', 'pipe'],
    });
    let stderr = '';
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk;
    });
    const closed = new Promise<number | null>((resolve, reject) => {
      child.once('error', reject);
      child.once('close', resolve);
    });
    await pipeline(Readable.from(input), child.stdin).catch(() => {});
    const code = await closed;
    if (code !== 0) {
      const why = stderr.trim() || `exit ${String(code)}`;
      throw new Error(`fleet: docker ${args[0]} failed: ${why}`);
    }
  }
}

/** The flags that label a thing of Docker's with its creator's labels. */
export function labelFlags(labels: Readonly<Record<string, string>>): string[] {
  return Object.entries(labels).flatMap(([key, value]) => [
    '--label',
    `fleet.label.${key}=${value}`,
  ]);
}
