// CPU profiles of a `pnpm perf` run (./run.mjs), with --profile <dir>: the
// client's, this process's, taken through the inspector; the gateway's and
// each box's helper's, which Node writes as each exits, told to by
// NODE_OPTIONS. Each is a .cpuprofile, which Chrome's DevTools open, named
// by whose it is; and what took the most of each one's time is printed.
import {Session} from 'node:inspector/promises';
import {readdir, readFile, rename, writeFile} from 'node:fs/promises';
import {join} from 'node:path';

/** NODE_OPTIONS that have a process write its profile to `dir` as it exits. */
export function profileOptions(dir) {
  return [process.env.NODE_OPTIONS, `--cpu-prof --cpu-prof-dir=${dir}`]
    .filter(Boolean)
    .join(' ');
}

/** Profile this process, the client, until the returned function writes it. */
export async function profileClient(dir) {
  const session = new Session();
  session.connect();
  await session.post('Profiler.enable');
  await session.post('Profiler.start');
  return async () => {
    const {profile} = await session.post('Profiler.stop');
    session.disconnect();
    await writeFile(join(dir, 'client.cpuprofile'), JSON.stringify(profile));
  };
}

/** Whose a profile Node wrote is: the gateway's, a helper's, or another's. */
function whoseOf(profile, gatewayPid, pid) {
  if (pid === gatewayPid) return 'gateway';
  const urls = profile.nodes.map(node => node.callFrame.url);
  return urls.some(url => url.includes('/fleet-box/lib/helper/'))
    ? 'helper'
    : undefined;
}

/** The functions that took the most of a profile's time, of their own. */
function topOf(profile, count = 12) {
  const self = new Map();
  const hits = new Map(profile.nodes.map(node => [node.id, 0]));
  for (const id of profile.samples) hits.set(id, hits.get(id) + 1);
  let total = 0;
  for (const node of profile.nodes) {
    const {functionName, url, lineNumber} = node.callFrame;
    const where =
      url === ''
        ? ''
        : ` ${url.replace(/^.*\/(packages|node_modules)\//u, '')}:${lineNumber + 1}`;
    const key = `${functionName || '(anonymous)'}${where}`;
    const n = hits.get(node.id);
    self.set(key, (self.get(key) ?? 0) + n);
    total += n;
  }
  return [...self]
    .sort((a, b) => b[1] - a[1])
    .slice(0, count)
    .map(
      ([key, n]) =>
        `    ${((100 * n) / total).toFixed(1).padStart(5)}%  ${key}`,
    );
}

/**
 * Name the profiles Node wrote in `dir` by whose they are, dropping others',
 * as the gateway's init's, and print what took each one's time.
 */
export async function reportProfiles(dir, gatewayPid) {
  const helpers = [];
  for (const file of (await readdir(dir)).sort()) {
    const pid = /^CPU\.[\d.]+?\.(\d+)\.\d+\.\d+\.cpuprofile$/u.exec(file)?.[1];
    if (pid === undefined) continue;
    const profile = JSON.parse(await readFile(join(dir, file), 'utf8'));
    const whose = whoseOf(profile, gatewayPid, Number(pid));
    if (whose === 'helper') helpers.push(file);
    const name =
      whose === 'helper'
        ? `helper-${helpers.length}`
        : (whose ?? `other-${pid}`);
    await rename(join(dir, file), join(dir, `${name}.cpuprofile`));
  }
  console.log(`\nCPU profiles in ${dir}, the most of each one's own time:`);
  for (const file of (await readdir(dir)).sort()) {
    if (!file.endsWith('.cpuprofile') || file.startsWith('other-')) continue;
    const profile = JSON.parse(await readFile(join(dir, file), 'utf8'));
    console.log(`  ${file.replace(/\.cpuprofile$/u, '')}:`);
    for (const line of topOf(profile)) console.log(line);
  }
}
