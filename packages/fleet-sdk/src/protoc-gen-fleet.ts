#!/usr/bin/env node
/**
 * `protoc-gen-fleet`: the plugin (./plugin.ts), run as buf and protoc run
 * one, a request on stdin and its files on stdout.
 * @module @sleepymug/fleet-sdk/protoc-gen-fleet
 */

import {runPlugin} from './plugin.ts';

try {
  await runPlugin(process.stdin, bytes => {
    process.stdout.write(bytes);
  });
} catch (error) {
  process.stderr.write(
    `protoc-gen-fleet: ${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exitCode = 1;
}
