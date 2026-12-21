/**
 * The compatibility check: what an image must have for a box to run it, as
 * requirements, each met or not by what was found of the image, so that a
 * requirement is added as one more of them. What is found is the box
 * backend's to say (../boxes/driver.ts): the image's platform and
 * entrypoint, what {@link PROBE_SCRIPT} prints, run by the image's own
 * `/bin/sh`, and what the helper says of itself, run on the Node the probe
 * found as a box runs it, through the image's entrypoint. The gateway
 * copies the helper into each box, whose Node the image's is, as new as
 * fleet-box's `engines` asks; the driver's terminals need `sh` and `kill`
 * (../boxes/docker.ts); and the helper copies trees with GNU tar
 * (@sleepymug/fleet-protocol/pack).
 * @module @sleepymug/fleet-gateway/images/compat
 */

import {createRequire} from 'node:module';
import {
  GATEWAY_VARIABLE,
  HELPER_CHECK_MARK,
  TOKEN_VARIABLE,
  type HelperCheckReport,
} from '@sleepymug/fleet-protocol/layout';
import type {BoxPlatform, ImageInfo, InImage} from '../boxes/driver.ts';

/** One requirement, as an image meets it. */
export interface RequirementResult {
  /** What it is: platform, sh, kill, node or helper. */
  name: string;
  met: boolean;
  /** What it needs. */
  needs: string;
  /** What the image has; `none` for nothing. */
  found: string;
}

/** What is known of an image, for the check. */
export interface ImageFacts {
  /** Where boxes run. */
  platform: BoxPlatform;
  image: ImageInfo;
  /** What {@link PROBE_SCRIPT} printed, or why the image's sh could not run. */
  probe: InImage;
  /**
   * What the helper's check printed, or why it did not end well; none when the
   * probe found no Node to run it on.
   */
  helper?: InImage;
  /** The user a box's container starts its helper as, by its uid. */
  helperUid: number;
}

/** An image's Node, as the probe found it. */
export interface FoundNode {
  /** Its absolute path. */
  path: string;
  /** Its version, such as v24.11.0. */
  version: string;
}

interface Requirement {
  name: string;
  needs: (facts: ImageFacts) => string;
  check: (facts: ImageFacts) => {met: boolean; found: string};
}

/**
 * What the image's sh runs: where `node`, `kill`, `bash` and `tar` are, `kill`
 * maybe the shell's own, Node's version and the first line of tar's, each on a
 * line of its own.
 */
export const PROBE_SCRIPT: string = [
  'printf "node=%s\\n" "$(command -v node)"',
  'printf "kill=%s\\n" "$(command -v kill)"',
  'printf "bash=%s\\n" "$(command -v bash)"',
  'node=$(command -v node) && printf "version=%s\\n" "$("$node" --version 2>/dev/null)"',
  'printf "tar=%s\\n" "$(command -v tar)"',
  'tar=$(command -v tar) && printf "tarversion=%s\\n" "$("$tar" --version 2>/dev/null | head -n 1)"',
  'exit 0',
].join('\n');

/**
 * The oldest Node the helper runs on, as fleet-box's `engines` says it, such
 * as 22.18.
 */
export const NODE_FLOOR: string = floorOf(
  (
    createRequire(import.meta.url)('@sleepymug/fleet-box/package.json') as {
      engines?: {node?: string};
    }
  ).engines?.node,
);

const REQUIREMENTS: readonly Requirement[] = [
  {
    name: 'platform',
    needs: ({platform}) => `${platform.os}/${platform.arch}, as the boxes run`,
    check: ({platform, image}) => ({
      met: image.os === platform.os && image.arch === platform.arch,
      found: `${image.os}/${image.arch}`,
    }),
  },
  {
    name: 'sh',
    needs: () => '/bin/sh',
    check: ({probe}) =>
      probe.ran
        ? {met: true, found: '/bin/sh'}
        : {met: false, found: `none: ${probe.error}`},
  },
  {
    name: 'kill',
    needs: () => 'kill, in sh or on the PATH',
    check: ({probe}) => {
      const kill = probe.ran ? (fieldsOf(probe.stdout).kill ?? '') : '';
      return kill === ''
        ? {met: false, found: 'none'}
        : {met: true, found: kill.startsWith('/') ? kill : `${kill}, in sh`};
    },
  },
  {
    name: 'bash',
    needs: () => 'bash on the PATH',
    check: ({probe}) => {
      const bash = probe.ran ? (fieldsOf(probe.stdout).bash ?? '') : '';
      return bash.startsWith('/')
        ? {met: true, found: bash}
        : {met: false, found: 'none'};
    },
  },
  {
    // The helper copies trees with it, writing through the box's own
    // symlinks as GNU tar's --keep-directory-symlink does.
    name: 'tar',
    needs: () => 'GNU tar on the PATH',
    check: ({probe}) => {
      const fields = probe.ran ? fieldsOf(probe.stdout) : {};
      const tar = fields.tar ?? '';
      const version = fields.tarversion ?? '';
      if (tar === '') return {met: false, found: 'none'};
      return {
        met: version.includes('GNU tar'),
        found: `${version || 'no version'} at ${tar}`,
      };
    },
  },
  {
    name: 'node',
    needs: () => `node ${NODE_FLOOR} or later on the PATH`,
    check: facts => {
      const node = nodeOf(facts.probe);
      if (node === undefined) return {met: false, found: 'none'};
      return {
        met: atLeast(node.version, NODE_FLOOR),
        found: `${node.version || 'no version'} at ${node.path}`,
      };
    },
  },
  {
    name: 'helper',
    needs: ({image, helperUid}) =>
      `the helper run on that Node${through(image)}, as ${userOf(helperUid)}, given $${GATEWAY_VARIABLE} and $${TOKEN_VARIABLE}`,
    check: helperRan,
  },
];

/**
 * What the check asks, as one string: a record checked against another is
 * checked again.
 */
export const REQUIREMENTS_ASKED: string = [
  ...REQUIREMENTS.map(requirement => requirement.name),
  `node>=${NODE_FLOOR}`,
].join(' ');

/** Each requirement, as the image meets it. */
export function checkImage(facts: ImageFacts): RequirementResult[] {
  return REQUIREMENTS.map(requirement => ({
    name: requirement.name,
    needs: requirement.needs(facts),
    ...requirement.check(facts),
  }));
}

/** The image's Node, if the probe found one at an absolute path. */
export function nodeOf(probe: InImage): FoundNode | undefined {
  if (!probe.ran) return undefined;
  const fields = fieldsOf(probe.stdout);
  const path = fields.node ?? '';
  return path.startsWith('/')
    ? {path, version: fields.version ?? ''}
    : undefined;
}

/** How the helper ran, as its check found it. */
function helperRan({image, helper, helperUid}: ImageFacts): {
  met: boolean;
  found: string;
} {
  if (helper === undefined) return {met: false, found: 'not run, with no Node'};
  if (!helper.ran) {
    return {met: false, found: `failed: ${oneLine(helper.error)}`};
  }
  const report = helperReportOf(helper.stdout);
  if (report === undefined) {
    return {met: false, found: `never ran${through(image)}`};
  }
  const wrong: string[] = [];
  if (report.uid !== helperUid) wrong.push(`as ${userOf(report.uid)}`);
  const missing = [
    ...(report.gateway ? [] : [`$${GATEWAY_VARIABLE}`]),
    ...(report.token ? [] : [`$${TOKEN_VARIABLE}`]),
  ];
  if (missing.length > 0) wrong.push(`without ${missing.join(' and ')}`);
  return wrong.length === 0
    ? {met: true, found: `ran as ${userOf(report.uid)}${through(image)}`}
    : {met: false, found: `ran ${wrong.join(', ')}${through(image)}`};
}

/**
 * What the helper said of itself, on its line, the last if there are more;
 * none if it said nothing.
 */
function helperReportOf(stdout: string): HelperCheckReport | undefined {
  const line = stdout
    .split('\n')
    .reverse()
    .find(each => each.startsWith(`${HELPER_CHECK_MARK} `));
  if (line === undefined) return undefined;
  try {
    const report = JSON.parse(
      line.slice(HELPER_CHECK_MARK.length + 1),
    ) as Partial<HelperCheckReport>;
    return typeof report.uid === 'number' &&
      typeof report.gateway === 'boolean' &&
      typeof report.token === 'boolean'
      ? {uid: report.uid, gateway: report.gateway, token: report.token}
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * An error, as what it printed, on one line: its lines of text, not its stack's
 * frames, nor what is not text, as a program run as a script prints.
 */
function oneLine(error: string): string {
  return error
    .split('\n')
    .map(line => line.trim())
    .filter(
      line =>
        line !== '' &&
        !line.startsWith('at ') &&
        // eslint-disable-next-line no-control-regex
        !/[\u0000-\u0008\u000e-\u001f\ufffd]/u.test(line),
    )
    .join(' ');
}

/** `, through <entrypoint>` for an image with one, else nothing. */
function through(image: ImageInfo): string {
  return image.entrypoint.length === 0
    ? ''
    : `, through its entrypoint ${image.entrypoint.join(' ')}`;
}

/** A user, by its uid: root, or `uid <n>`. */
function userOf(uid: number): string {
  return uid === 0 ? 'root' : `uid ${String(uid)}`;
}

/** The probe's `<name>=<value>` lines. */
function fieldsOf(stdout: string): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const line of stdout.split('\n')) {
    const at = line.indexOf('=');
    if (at > 0) fields[line.slice(0, at)] = line.slice(at + 1).trim();
  }
  return fields;
}

/** The version of a `>=<version>` range, such as 22.18 of `>=22.18`. */
function floorOf(range: string | undefined): string {
  const floor = /^>=\s*(\d+(?:\.\d+){0,2})$/u.exec(range ?? '')?.[1];
  if (floor === undefined) {
    throw new Error(
      `fleet: fleet-box's engines.node is >=<major>[.<minor>[.<patch>]], not ${String(range)}`,
    );
  }
  return floor;
}

/**
 * Whether `version`, as `node --version` prints it, such as v22.18.0, is
 * `floor` or later, a part `floor` leaves out being 0.
 */
function atLeast(version: string, floor: string): boolean {
  const found = /^v(\d+)\.(\d+)\.(\d+)/u.exec(version)?.slice(1).map(Number);
  if (found === undefined) return false;
  const wanted = floor.split('.').map(Number);
  for (const [at, part] of found.entries()) {
    const least = wanted[at] ?? 0;
    if (part !== least) return part > least;
  }
  return true;
}
