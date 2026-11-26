#!/usr/bin/env node
// Runs the tests of what runs in a box on the oldest Node it runs on, the
// floor fleet-box's engines says, in Docker's node:<floor>-slim, as the
// user running this, in a UTF-8 locale, the repository mounted read-only at
// its own path, and the folder its packages' dependencies are installed in,
// if another: the built tests of fleet-box, fleet-protocol and
// fleet-service-client, which `pnpm build` makes.
import {spawnSync} from 'node:child_process';
import {readFileSync, realpathSync} from 'node:fs';
import {join} from 'node:path';

const root = join(import.meta.dirname, '..');
const range = JSON.parse(
  readFileSync(join(root, 'packages/fleet-box/package.json'), 'utf8'),
).engines.node;
const floor = /^>=\s*(\d+(?:\.\d+){0,2})$/u.exec(range)?.[1];
if (floor === undefined) {
  throw new Error(`fleet-box's engines.node is not >=<version>: ${range}`);
}
const version = [...floor.split('.'), '0', '0'].slice(0, 3).join('.');
const image = `node:${version}-slim`;

const packages = [
  ['packages/fleet-box', 'lib'],
  ['packages/fleet-protocol', 'lib'],
  ['packages/fleet-service-client', 'lib'],
];
// Where pnpm keeps the packages' dependencies: below the repository, or the
// root of a workspace it is a part of.
const installed = realpathSync(
  join(root, 'packages/fleet-box/node_modules/@bufbuild/protobuf'),
).split('/node_modules/.pnpm/')[0];
const volumes = [
  root,
  ...(installed.startsWith(`${root}/`) || installed === root
    ? []
    : [installed]),
].flatMap(dir => ['--volume', `${dir}:${dir}:ro`]);
let failed = false;
for (const [dir, out] of packages) {
  console.log(`== ${dir} on ${image}`);
  const {status} = spawnSync(
    'docker',
    [
      'run',
      '--rm',
      '--user',
      `${process.getuid()}:${process.getgid()}`,
      // So that a system tar, which a test reads, lists names as they are.
      '--env',
      'LC_ALL=C.UTF-8',
      ...volumes,
      '--workdir',
      join(root, dir),
      image,
      'node',
      '--test',
      '--test-reporter=dot',
      `${out}/**/*.test.js`,
    ],
    {stdio: 'inherit'},
  );
  if (status !== 0) failed = true;
}
process.exitCode = failed ? 1 : 0;
