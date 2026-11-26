#!/usr/bin/env node
// Builds and tests a service out of this repository, as its author would,
// from fleet's packages as they would be published: each packed with
// `pnpm pack`, then installed, in place of npm's, into a project of its own
// in a temporary folder, whose package.json, tsconfig.json, buf.yaml and
// buf.gen.yaml are those docs/fleet/services/writing.md gives, and whose
// schema and sources are fleet-notes'; there it runs `pnpm gen`, makes
// src/gen afresh, and `pnpm test`. Run by hand, `pnpm try:service`, with
// `--keep` to leave the folder.
import {execFileSync} from 'node:child_process';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const root = join(import.meta.dirname, '..');
const keep = process.argv.includes('--keep');

// What a service's server, its test and its generation import, and what
// those import of fleet's.
const PACKAGES = [
  'fleet-protocol',
  'fleet-service-client',
  'fleet-box',
  'fleet-sdk',
  'fleet',
];

const run = (command, args, cwd) => {
  console.log(`== ${command} ${args.join(' ')}`);
  execFileSync(command, args, {cwd, stdio: 'inherit'});
};

// The files the guide gives, each a fence whose info string names it.
const guide = readFileSync(
  join(root, 'docs/fleet/services/writing.md'),
  'utf8',
);
const files = new Map(
  [...guide.matchAll(/^```\w+ ([\w.-]+)\n([\s\S]*?)^```$/gmu)].map(
    ([, name, content]) => [name, content],
  ),
);
for (const name of [
  'package.json',
  'tsconfig.json',
  'buf.yaml',
  'buf.gen.yaml',
]) {
  if (!files.has(name)) {
    throw new Error(`docs/fleet/services/writing.md gives no ${name}`);
  }
}

const dir = mkdtempSync(join(tmpdir(), 'fleet-service-'));
try {
  const packed = join(dir, 'packed');
  mkdirSync(packed);
  for (const name of PACKAGES) {
    run(
      'pnpm',
      ['pack', '--pack-destination', packed],
      join(root, 'packages', name),
    );
  }
  const tarballs = new Map(
    readdirSync(packed).map(file => [
      `@sleepymug/${/^sleepymug-(.+)-\d+\.\d+\.\d+.*\.tgz$/u.exec(file)[1]}`,
      join(packed, file),
    ]),
  );

  const project = join(dir, 'service');
  mkdirSync(project);
  for (const [name, content] of files) {
    writeFileSync(join(project, name), content);
  }
  // fleet's packages as packed here, wherever the project's tree has them.
  writeFileSync(
    join(project, 'pnpm-workspace.yaml'),
    [
      'overrides:',
      ...[...tarballs].map(
        ([name, tarball]) =>
          `  '${name}': ${JSON.stringify(`file:${tarball}`)}`,
      ),
      'allowBuilds:',
      "  '@bufbuild/buf': false",
      '  node-pty: true',
      '',
    ].join('\n'),
  );
  cpSync(join(root, 'services/notes/proto'), join(project, 'proto'), {
    recursive: true,
  });
  mkdirSync(join(project, 'src'));
  for (const file of [
    'main.ts',
    'notebooks.ts',
    'service.ts',
    'notes.test.ts',
  ]) {
    cpSync(join(root, 'services/notes/src', file), join(project, 'src', file));
  }

  run('pnpm', ['install'], project);
  run('pnpm', ['gen'], project);
  run('pnpm', ['test'], project);
  console.log(
    '== the service builds and passes its test out of the repository',
  );
} finally {
  if (keep) {
    console.log(`== left in ${dir}`);
  } else {
    rmSync(dir, {recursive: true, force: true});
  }
}
