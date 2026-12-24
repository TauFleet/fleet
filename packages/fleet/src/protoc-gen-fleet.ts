#!/usr/bin/env node
/**
 * `protoc-gen-fleet`: the plugin (./plugin.ts), run as buf and protoc run
 * one, a request on stdin and its files on stdout.
 * @module @sleepymug/fleet/protoc-gen-fleet
 */

import {runPlugin} from './plugin.ts';

try {
  await runPlugin(process.stdin, bytes => {
    process.stdout.write(bytes);
  });
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`protoc-gen-fleet: ${message}\n`);
  process.exitCode = 1;
}
