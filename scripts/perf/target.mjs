// What a `pnpm perf` run (./run.mjs) measures, with --target: the gateway it
// starts, whose helper comes with it, as the gateway copies the fleet-box
// installed beside it into each box, and the SDK its client calls through.
// `checkout`, this one's, by default; `installed`, the fleet-gateway and
// fleet commands on the PATH, each followed to its package through an npm
// install's symlink or a pnpm shim's target; or a folder, another checkout,
// a workspace with fleet as its fleet/, or a project with both packages
// installed, as Node resolves them from it.
import {execFileSync} from 'node:child_process';
import {constants} from 'node:fs';
import {access, lstat, readFile, realpath} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {delimiter, dirname, join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const GATEWAY = '@sleepymug/fleet-gateway';
const SDK = '@sleepymug/fleet';

/** A package as found: its name, version, folder, and commit if in git. */
async function packageAt(dir) {
  const pkg = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8'));
  let commit;
  try {
    const at = (...args) =>
      execFileSync('git', ['-C', dir, ...args], {
        stdio: ['ignore', 'pipe', 'ignore'],
      })
        .toString()
        .trim();
    commit = at('rev-parse', 'HEAD');
    if (at('status', '--porcelain', '--', '.') !== '') commit += '-dirty';
  } catch {
    // Not in a checkout: an install.
  }
  return {
    name: pkg.name,
    version: pkg.version,
    dir,
    ...(commit === undefined ? {} : {commit}),
    pkg,
  };
}

/** The folder of the package named `name` that holds `file`. */
async function packageHolding(file, name) {
  for (let dir = dirname(file); dir !== dirname(dir); dir = dirname(dir)) {
    try {
      const pkg = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8'));
      if (pkg.name === name) return dir;
    } catch {
      // No package.json here: go up.
    }
  }
  throw new Error(`fleet perf: ${file} is in no package ${name}`);
}

/**
 * Where `command` is on the PATH, as the shell would find it, passing over a
 * project's own node_modules/.bin, which a package manager's script puts
 * first: what it has is that project's, not installed.
 */
async function onPath(command) {
  for (const dir of (process.env.PATH ?? '').split(delimiter)) {
    if (dir === '' || /(^|[/\\])node_modules[/\\]\.bin[/\\]?$/u.test(dir)) {
      continue;
    }
    const path = join(dir, command);
    try {
      await access(path, constants.X_OK);
      return path;
    } catch {
      // Not here.
    }
  }
  throw new Error(`fleet perf: no ${command} on the PATH`);
}

/**
 * The file a command on the PATH runs: an npm install's symlink followed, or a
 * pnpm shim's target, which it names in a comment.
 */
async function commandTarget(path) {
  if ((await lstat(path)).isSymbolicLink()) return realpath(path);
  const text = await readFile(path, 'utf8');
  const target = /^# cmd-shim-target=(.+)$/mu.exec(text)?.[1];
  if (target === undefined) {
    throw new Error(
      `fleet perf: ${path} is neither a symlink nor a pnpm shim, so its package is unknown`,
    );
  }
  // A target relative to the shim's own folder, as a project's local shim has.
  return realpath(resolve(dirname(path), target.trim()));
}

/** The fleet checkout `dir` is, or a workspace's, its fleet/; none else. */
async function checkoutIn(dir) {
  for (const fleet of [dir, join(dir, 'fleet')]) {
    try {
      await access(join(fleet, 'packages/fleet-gateway/package.json'));
      return fleet;
    } catch {
      // Not a checkout.
    }
  }
  return undefined;
}

/** A package installed where Node resolves it from `dir`. */
async function resolvedFrom(dir, name) {
  const require = createRequire(join(dir, 'noop.js'));
  let file;
  try {
    file = require.resolve(`${name}/package.json`);
  } catch {
    throw new Error(
      `fleet perf: ${name} is not installed where ${dir} resolves it`,
    );
  }
  return dirname(await realpath(file));
}

/**
 * What `spec` names, as the run starts it: the gateway's command, its argv,
 * the SDK's module, and the packages, to say in the run's record.
 */
export async function resolveTarget(spec, checkout) {
  let gatewayDir;
  let sdkDir;
  let command;
  if (spec === 'installed') {
    command = await onPath('fleet-gateway');
    gatewayDir = await packageHolding(await commandTarget(command), GATEWAY);
    sdkDir = await packageHolding(
      await commandTarget(await onPath('fleet')),
      SDK,
    );
  } else {
    const dir = resolve(spec === 'checkout' ? checkout : spec);
    // A fleet checkout, or a workspace with fleet as its fleet/, else a
    // project that installs both.
    const fleet = await checkoutIn(dir);
    if (fleet !== undefined) {
      gatewayDir = join(fleet, 'packages/fleet-gateway');
      sdkDir = join(fleet, 'packages/fleet');
    } else {
      gatewayDir = await resolvedFrom(dir, GATEWAY);
      sdkDir = await resolvedFrom(dir, SDK);
    }
  }
  const gateway = await packageAt(gatewayDir);
  const sdk = await packageAt(sdkDir);
  const main = join(gateway.dir, gateway.pkg.bin['fleet-gateway']);
  const entry = sdk.pkg.exports?.['.']?.default ?? sdk.pkg.main;
  return {
    spec,
    // An installed command runs as itself, its shim choosing its Node.
    gateway: command === undefined ? [process.execPath, main] : [command],
    sdk: pathToFileURL(join(sdk.dir, entry)).href,
    packages: [gateway, sdk].map(({name, version, dir, commit}) => ({
      name,
      version,
      dir,
      ...(commit === undefined ? {} : {commit}),
    })),
  };
}

/** The packages a target resolved to, as a line says them. */
export function describeTarget(target) {
  return target.packages
    .map(
      p =>
        `${p.name} ${p.version} at ${p.dir}${p.commit === undefined ? '' : ` (${p.commit.slice(0, 12)})`}`,
    )
    .join(', ');
}
