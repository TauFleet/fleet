#!/usr/bin/env node
// Runs fleet's performance tests, each a case of CASES, against a gateway of
// their own, in a home made for the run, of the gateway and its client's
// configs alike, so that nothing of this machine's own, ~/.fleet or
// ~/.config, is read or written: its boxes Docker's, unless --driver says
// local. What each step of a case took is printed as it ends, then a table of
// them all, and, with --json, written to a file, with what the run measured
// and the driver, to compare one run with another.
//
//   pnpm perf [<case> …] [--target checkout|installed|<dir>]
//             [--driver docker|local] [--json <file>] [--keep]
//             [--profile <dir>] [--box-env <k>=<v> …] [--image <image>]
//             [<a case's options> …]
//
// Every case without one named, each this checkout's; --target is what they
// measure, the gateway, its helper and the SDK alike, this checkout's unless
// it says the installed commands or a folder (./target.mjs); --keep leaves the home, and the gateway's log
// in it, once the run ends; --profile writes CPU profiles of the client, the
// gateway and the boxes' helpers to a folder, the local driver's helpers
// alone, which run on this machine (./profile.mjs); --box-env sets a
// variable of each box's, its helper's too; --image admits an image, as the
// compatibility check passes it, and makes the boxes from it in place of the
// gateway's own. `pnpm build` makes what this checkout runs; another target
// runs as it was last built or installed.
import {execFileSync, spawn} from 'node:child_process';
import {mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {parseArgs} from 'node:util';
import copy from './copy.mjs';
import {profileClient, profileOptions, reportProfiles} from './profile.mjs';
import {describeTarget, resolveTarget} from './target.mjs';

/** The cases, by name: each a module's default export (./copy.mjs). */
const CASES = Object.fromEntries([copy].map(c => [c.name, c]));

const root = join(import.meta.dirname, '..', '..');

const COMMON = {
  target: {type: 'string', default: 'checkout'},
  driver: {type: 'string', default: 'docker'},
  json: {type: 'string'},
  keep: {type: 'boolean', default: false},
  profile: {type: 'string'},
  'box-env': {type: 'string', multiple: true, default: []},
  image: {type: 'string'},
  help: {type: 'boolean', short: 'h', default: false},
};

function usage() {
  const lines = [
    'usage: pnpm perf [<case> …] [--target checkout|installed|<dir>] [--driver docker|local] [--json <file>] [--keep] [--profile <dir>] [--box-env <k>=<v> …] [--image <image>] [<option> …]',
    '',
    ...Object.values(CASES).flatMap(c => [
      `${c.name}: ${c.about}`,
      ...Object.entries(c.options).map(
        ([name, option]) =>
          `  --${name} <${option.type === 'boolean' ? 'on' : 'value'}>  ${option.about}, ${option.default} by default`,
      ),
    ]),
  ];
  return lines.join('\n');
}

const options = {...COMMON};
for (const c of Object.values(CASES)) {
  for (const [name, {type, default: given}] of Object.entries(c.options)) {
    options[name] = {type, default: given};
  }
}
let parsed;
try {
  parsed = parseArgs({options, allowPositionals: true});
} catch (error) {
  console.error(`${error.message}\n\n${usage()}`);
  process.exit(2);
}
const {values, positionals} = parsed;
if (values.help) {
  console.log(usage());
  process.exit(0);
}
const unknown = positionals.filter(name => !Object.hasOwn(CASES, name));
if (unknown.length > 0 || !['docker', 'local'].includes(values.driver)) {
  console.error(
    `${unknown.length > 0 ? `no case ${unknown.join(', ')}` : `no driver ${values.driver}`}\n\n${usage()}`,
  );
  process.exit(2);
}
if (values.profile !== undefined && values.driver !== 'local') {
  console.error(
    "--profile takes --driver local, whose boxes' helpers run here",
  );
  process.exit(2);
}
const profile =
  values.profile === undefined ? undefined : resolve(values.profile);
const chosen = (positionals.length > 0 ? positionals : Object.keys(CASES)).map(
  name => CASES[name],
);

// The run's home, and the configs, set before the SDK reads them: this
// process's client and the gateway it starts find the run's alone.
const home = await mkdtemp(join(tmpdir(), 'fleet-perf-'));
Object.assign(process.env, {
  FLEET_HOME: join(home, 'fleet'),
  FLEET_GATEWAY_CONFIG: join(home, 'gateway.yaml'),
  FLEET_CONFIG: join(home, 'client.yaml'),
});
for (const name of ['FLEET_ADDRESS', 'FLEET_TOKEN']) delete process.env[name];
const log = join(home, 'gateway.log');

let target;
try {
  target = await resolveTarget(values.target, root);
} catch (error) {
  console.error(error.message);
  await rm(home, {recursive: true, force: true});
  process.exit(2);
}
const [gatewayCommand, ...gatewayArgs] = target.gateway;

// The SDK, imported once the environment says the run's home.
const {Fleet} = await import(target.sdk);

/** The resident memory of a process, in bytes, as Linux says it now. */
async function rssOf(pid) {
  try {
    const status = await readFile(`/proc/${pid}/status`, 'utf8');
    const kb = /^VmRSS:\s+(\d+) kB$/mu.exec(status)?.[1];
    return kb === undefined ? 0 : Number(kb) * 1024;
  } catch {
    return 0;
  }
}

let gateway;
let fleet;
const boxes = [];
const results = [];

/** Stop what the run started, and remove its home unless kept. */
async function cleanUp() {
  for (const box of boxes) await box.remove().catch(() => {});
  await fleet?.close().catch(() => {});
  if (gateway !== undefined && gateway.exitCode === null) {
    const exited = new Promise(resolve => gateway.once('exit', resolve));
    gateway.kill('SIGINT');
    await Promise.race([exited, new Promise(r => setTimeout(r, 10_000))]);
    gateway.kill('SIGKILL');
  }
  if (values.keep) {
    console.log(`kept ${home}`);
  } else {
    await rm(home, {recursive: true, force: true});
  }
}

process.once('SIGINT', () => {
  void cleanUp().finally(() => process.exit(130));
});

/** The gateway, started in the run's home, once it answers. */
async function startGateway() {
  execFileSync(gatewayCommand, [...gatewayArgs, 'init'], {stdio: 'ignore'});
  const {openSync} = await import('node:fs');
  const out = openSync(log, 'a');
  gateway = spawn(gatewayCommand, [...gatewayArgs, '--driver', values.driver], {
    stdio: ['ignore', out, out],
  });
  const deadline = Date.now() + 60_000;
  for (;;) {
    if (gateway.exitCode !== null) {
      throw new Error(`the gateway exited, ${gateway.exitCode}: see ${log}`);
    }
    try {
      return await Fleet.connect();
    } catch (error) {
      if (Date.now() > deadline) throw error;
      await new Promise(r => setTimeout(r, 200));
    }
  }
}

/** A size in bytes as a person reads it. */
export function sizeOf(bytes) {
  const units = ['B', 'KiB', 'MiB', 'GiB'];
  let n = bytes;
  let unit = 0;
  while (n >= 1024 && unit < units.length - 1) {
    n /= 1024;
    unit++;
  }
  return `${unit === 0 ? n : n.toFixed(1)} ${units[unit]}`;
}

/** What a case is given: the client, boxes, and a step's measure. */
function contextOf(c, scratch) {
  return {
    fleet,
    driver: values.driver,
    scratch,
    /** A box, started, removed as the run ends. */
    async box() {
      const env = Object.fromEntries(
        values['box-env'].map(pair => {
          const at = pair.indexOf('=');
          return [pair.slice(0, at), pair.slice(at + 1)];
        }),
      );
      if (profile !== undefined) env.NODE_OPTIONS = profileOptions(profile);
      const box = await fleet.create({
        env,
        ...(values.image === undefined ? {} : {image: 'perf'}),
      });
      boxes.push(box);
      await box.start();
      return box;
    },
    /**
     * Run `fn`, a step that moves `bytes`, timing it and sampling the
     * gateway's memory and this process's as it runs.
     */
    async measure(step, bytes, fn) {
      const peak = {gateway: 0, client: 0};
      const sample = async () => {
        peak.gateway = Math.max(peak.gateway, await rssOf(gateway.pid));
        peak.client = Math.max(peak.client, process.memoryUsage().rss);
      };
      await sample();
      const timer = setInterval(() => void sample(), 100);
      const start = performance.now();
      try {
        await fn();
      } finally {
        clearInterval(timer);
      }
      const seconds = (performance.now() - start) / 1000;
      await sample();
      const result = {
        case: c.name,
        step,
        bytes,
        seconds,
        rate: bytes / seconds,
        gatewayRss: peak.gateway,
        clientRss: peak.client,
      };
      results.push(result);
      console.log(
        `  ${step}: ${sizeOf(bytes)} in ${seconds.toFixed(2)}s, ${sizeOf(result.rate)}/s; peak RSS gateway ${sizeOf(peak.gateway)}, client ${sizeOf(peak.client)}`,
      );
      return result;
    },
  };
}

function table() {
  const rows = [
    ['case', 'step', 'size', 'seconds', 'rate', 'gateway RSS', 'client RSS'],
    ...results.map(r => [
      r.case,
      r.step,
      sizeOf(r.bytes),
      r.seconds.toFixed(2),
      `${sizeOf(r.rate)}/s`,
      sizeOf(r.gatewayRss),
      sizeOf(r.clientRss),
    ]),
  ];
  const widths = rows[0].map((_, i) => Math.max(...rows.map(r => r[i].length)));
  return rows
    .map(r => r.map((cell, i) => cell.padEnd(widths[i])).join('  '))
    .join('\n');
}

let failed = false;
let stopProfile;
try {
  console.log(`== perf in ${home}, driver ${values.driver}`);
  console.log(`== target ${values.target}: ${describeTarget(target)}`);
  if (profile !== undefined) {
    await mkdir(profile, {recursive: true});
    process.env.NODE_OPTIONS = profileOptions(profile);
  }
  fleet = await startGateway();
  if (values.image !== undefined) {
    const admitted = await fleet.images.admit({
      name: 'perf',
      image: values.image,
      description: 'the image pnpm perf was told to run',
    });
    console.log(`admitted ${values.image}, Node ${admitted.nodeVersion}`);
  }
  if (profile !== undefined) stopProfile = await profileClient(profile);
  for (const c of chosen) {
    console.log(`== ${c.name}`);
    const scratch = join(home, 'scratch', c.name);
    await c.run(contextOf(c, scratch), values);
  }
} catch (error) {
  failed = true;
  console.error(
    `perf failed: ${error.stack ?? error}\nthe gateway's log: ${log}`,
  );
  values.keep = true;
} finally {
  if (results.length > 0) console.log(`\n${table()}`);
  if (values.json !== undefined && results.length > 0) {
    // The cases' own commit, beside what they measured.
    const cases = execFileSync('git', ['rev-parse', 'HEAD'], {cwd: root})
      .toString()
      .trim();
    await writeFile(
      values.json,
      `${JSON.stringify(
        {
          target: {spec: target.spec, packages: target.packages},
          cases,
          driver: values.driver,
          node: process.version,
          at: new Date().toISOString(),
          results,
        },
        null,
        2,
      )}\n`,
    );
  }
  const gatewayPid = gateway?.pid;
  await cleanUp();
  if (stopProfile !== undefined) {
    await stopProfile();
    await reportProfiles(profile, gatewayPid);
  }
}
process.exit(failed ? 1 : 0);
