/**
 * What a box gets of its services, as one tree, which its helper installs at
 * the layout's `fleet` as the box first starts (fleet-protocol's layout,
 * `TREE`): each service's client, `@fleet/<name>` made from its schema, or its
 * package, by the package's own name, linked, and what the made clients import,
 * in `node_modules`, none for a service whose spec says how programs use
 * another's; each service's own package, if it has one, in `services/<name>`,
 * its commands linked in `bin`; and the README, which says what the box runs,
 * its image, as the image was when the box was made, the volumes it mounts, and
 * what it has and how a program uses it. A box's image and volumes are fixed
 * when it is made, and its services are those whose `call` it holds as it
 * starts, each as registered then, or last, a command the first's of them that
 * has it; its tree's digest is that of what it is made from, so a box whose
 * services change is given its tree again.
 * @module @sleepymug/fleet-gateway/boxes/contents
 */

import {createHash} from 'node:crypto';
import {existsSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {join, posix} from 'node:path';
import {GENERATOR} from '../codegen/index.ts';
import {Code, ConnectError} from '@connectrpc/connect';
import {
  ADDRESS_VARIABLE,
  BOX_LAYOUT,
  CLIENT_SCOPE,
  clientPackage,
  TREE,
} from '@sleepymug/fleet-protocol/layout';
import {
  bytesEntry,
  linkEntry,
  treeEntries,
  writeTar,
  type WriteEntry,
} from '@sleepymug/fleet-protocol/pack';
import type {Spec} from '../services/records.ts';
import type {Specs} from '../services/specs.ts';
import type {Store} from '../store/store.ts';
import type {VolumeMount} from '../volumes/driver.ts';

/** A box's tree, to install. */
export interface Contents {
  readonly digest: string;
  /** The tree as an archive. */
  archive(): AsyncIterable<Uint8Array>;
}

/** What a box's tree is made from, beside its services' specs. */
export interface ContentsDeps {
  store: Store;
  specs: Specs;
  /** The digest of what the clients import, in the store, as a node_modules. */
  runtime: string;
}

/** A box's image, as its README says it, as admitted when the box was made. */
export interface BoxImage {
  /** Its admitted name. */
  name: string;
  /** The image, as the backend names it. */
  ref: string;
  /** What it is for, as its operator said; empty for nothing. */
  description: string;
  /** Its Node, by its absolute path. */
  node: string;
  /** That Node's version. */
  nodeVersion: string;
}

/** What is fixed of a box as it is made, which its README says. */
export interface BoxFacts {
  readonly image: BoxImage;
  readonly mounts: readonly VolumeMount[];
}

/**
 * A service's client in the box's node_modules, by its name: made from its
 * schema, or its package; or none, for a service whose spec says how programs
 * use another's.
 */
type Client =
  | {readonly kind: 'generated' | 'package'; readonly name: string}
  | {readonly kind: 'none'};

/** The commands a service has in the box, each the path of its program. */
type Commands = Readonly<Record<string, string>>;

/** A service, as the box has it. */
interface Part {
  readonly spec: Spec;
  readonly client: Client;
  readonly commands: Commands;
}

/** The tree of a box with `specs`, in that order, made as `facts` say. */
export async function contentsOf(
  specs: readonly Spec[],
  facts: BoxFacts,
  deps: ContentsDeps,
): Promise<Contents> {
  const {store, runtime} = deps;
  const parts = await partsOf(specs, deps.specs);
  checkPackages(parts, join(store.path(runtime), TREE.modules));
  const digest = digestOf(specs, facts, runtime);
  const readme = await readmeOf(facts, parts, store);
  return {digest, archive: () => writeTar(entriesOf(readme, parts, deps))};
}

/** Each of `specs`, with its client and its commands. */
async function partsOf(specs: readonly Spec[], all: Specs): Promise<Part[]> {
  const bins = await Promise.all(specs.map(spec => all.bin(spec)));
  const clients = await Promise.all(specs.map(spec => clientOf(spec, all)));
  const commands = firstOnly(bins);
  return specs.map((spec, i) => ({
    spec,
    client: clients[i] as Client,
    commands: commands[i] as Commands,
  }));
}

/** Services' commands, one that several have left the first of them alone. */
function firstOnly(bins: readonly Commands[]): Commands[] {
  const linked = new Set<string>();
  return bins.map(bin => {
    const fresh = Object.entries(bin).filter(([name]) => !linked.has(name));
    for (const [name] of fresh) {
      linked.add(name);
    }
    return Object.fromEntries(fresh);
  });
}

async function clientOf(spec: Spec, specs: Specs): Promise<Client> {
  if (spec.client === '') {
    return {kind: 'generated', name: clientPackage(spec.name)};
  }
  if (spec.package === '') return {kind: 'none'};
  const name = await specs.clientName(spec);
  if (name === undefined) {
    throw new ConnectError(
      `fleet: ${spec.name}'s client is its package, which has no name a package can have`,
      Code.FailedPrecondition,
    );
  }
  return {kind: 'package', name};
}

/**
 * Refuse a client whose package has the name of another in node_modules, a
 * service's before it or one of `modules`, what the made clients import:
 * linked over the other, it would leave the other's importers without it.
 */
function checkPackages(parts: readonly Part[], modules: string): void {
  const taken = new Set<string>();
  for (const {client} of parts) {
    if (client.kind !== 'package') continue;
    const {name} = client;
    const isTaken =
      name.startsWith(`${CLIENT_SCOPE}/`) ||
      taken.has(name) ||
      existsSync(join(modules, name));
    if (isTaken) {
      throw new ConnectError(
        `fleet: ${name}, a service's client, is another package's name in the box's node_modules`,
        Code.FailedPrecondition,
      );
    }
    taken.add(name);
  }
}

/** The digest of what a tree is made from. */
function digestOf(
  specs: readonly Spec[],
  facts: BoxFacts,
  runtime: string,
): string {
  const services = specs.map(spec => [
    spec.name,
    spec.generated,
    spec.client,
    spec.package,
    spec.commands,
  ]);
  const madeFrom = {generator: GENERATOR, runtime, ...facts, services};
  return createHash('sha256').update(JSON.stringify(madeFrom)).digest('hex');
}

/** The tree's entries. */
async function* entriesOf(
  readme: string,
  parts: readonly Part[],
  {store, runtime}: ContentsDeps,
): AsyncGenerator<WriteEntry> {
  yield bytesEntry(TREE.readme, readme);
  yield* treeEntries(store.path(runtime));
  for (const part of parts) {
    yield* clientEntries(part, store);
    yield* packageEntries(part, store);
  }
}

/** A service's client in node_modules, its package linked. */
async function* clientEntries(
  {spec, client}: Part,
  store: Store,
): AsyncGenerator<WriteEntry> {
  if (client.kind === 'none') return;
  const at = posix.join(TREE.modules, client.name);
  if (client.kind === 'generated') {
    yield* treeEntries(store.path(spec.generated), at);
  } else {
    yield linkEntry(at, posix.relative(posix.dirname(at), packagePlace(spec)));
  }
}

/** A service's package, if it has one, and its commands, linked. */
async function* packageEntries(
  {spec, commands}: Part,
  store: Store,
): AsyncGenerator<WriteEntry> {
  if (spec.package === '') return;
  const at = packagePlace(spec);
  const programs = new Set(Object.values(commands));
  for await (const entry of treeEntries(store.path(spec.package), at)) {
    const isProgram =
      entry.type === 'file' && programs.has(posix.relative(at, entry.name));
    // A command is made executable, whatever its mode where its server
    // installed it.
    yield isProgram ? {...entry, mode: entry.mode | 0o111} : entry;
  }
  for (const [command, path] of Object.entries(commands)) {
    yield linkEntry(posix.join(TREE.bin, command), posix.join('..', at, path));
  }
}

/** Where a service's own package is in the tree. */
function packagePlace(spec: Spec): string {
  return posix.join(TREE.services, spec.name);
}

/**
 * The box's README: what it runs, its image, and what every box has, as the
 * compatibility check holds an image to; the volumes it mounts; then what it
 * has, and how a program uses it, each service's part as its made client says
 * it, or its spec, of a package that is its client, or of another's, then its
 * commands, each with what its spec says it does.
 */
async function readmeOf(
  {image, mounts}: BoxFacts,
  parts: readonly Part[],
  store: Store,
): Promise<string> {
  const about = image.description === '' ? '.' : `: ${image.description}`;
  const lines = [
    '# This box',
    '',
    `It runs the image \`${image.name}\`, \`${image.ref}\`${about}`,
    `Its programs run as root, with Node.js ${image.nodeVersion} at ${image.node}, and \`/bin/sh\`, \`kill\`, \`bash\` and \`tar\` on the PATH.`,
    '',
    ...volumeLines(mounts),
    ...(parts.length === 0 ? ['This box has no services.'] : USING_SERVICES),
  ];
  for (const part of parts) {
    lines.push('', ...(await clientLines(part, store)), ...commandLines(part));
  }
  return `${lines.join('\n')}\n`;
}

/** What the README says of the volumes a box mounts; nothing for none. */
function volumeLines(mounts: readonly VolumeMount[]): string[] {
  if (mounts.length === 0) return [];
  return [
    'It mounts volumes, folders that are kept when this box is removed. Other boxes may mount them too, and each sees what another writes:',
    '',
    ...mounts.map(({volume, path, readOnly}) => {
      const use = readOnly ? 'to read alone' : 'to read and write';
      return `- \`${path}\`, ${use}: the volume \`${volume}\``;
    }),
    '',
  ];
}

/** How a box's programs use its services, whichever they are. */
const USING_SERVICES: readonly string[] = [
  `Each service has a client in ${BOX_LAYOUT.modules}: \`@fleet/<name>\`, whose \`index.d.ts\` declares its methods and the plain objects each takes and gives, unless its part below names its own; a service's own package, if it has one, is in ${BOX_LAYOUT.services}/<name>. A program below ${BOX_LAYOUT.fleet} imports the clients by name; one elsewhere needs a \`node_modules\` above it that links them. Run programs with \`node\`:`,
  '',
  '```sh',
  `cat > ${BOX_LAYOUT.programs}/<task>.mjs <<'EOF'`,
  "import { <client> } from '@fleet/<name>'",
  'console.log(await <client>.<method>({ /* the request */ }))',
  'EOF',
  `node ${BOX_LAYOUT.programs}/<task>.mjs`,
  '```',
  '',
  'curl calls a method that answers once: `<package>.<Service>` as a heading below names it, `<Method>` capitalized, and the request JSON as protobuf maps it: fields in lower camel case, bytes in base64, 64-bit integers as strings, dates as RFC 3339.',
  '',
  '```sh',
  `curl -s --unix-socket ${BOX_LAYOUT.socket} -H 'content-type: application/json' -d '<request>' http://fleet/services/<name>/<package>.<Service>/<Method>`,
  '```',
  '',
  `The clients reach the gateway on this box's own socket, ${BOX_LAYOUT.socket}, which \`$${ADDRESS_VARIABLE}\` names for every program, as the box.`,
];

/** A service's part of the README: what it is, and how its client is used. */
async function clientLines(
  {spec, client}: Part,
  store: Store,
): Promise<string[]> {
  if (client.kind === 'generated') {
    const file = join(store.path(spec.generated), 'README.md');
    const readme = await readFile(file, 'utf8');
    return [readme.trimEnd()];
  }
  const use =
    client.kind === 'package'
      ? `Its client is its package, \`${client.name}\`, typed beside its code: ${spec.client}`
      : spec.client;
  return [`## ${spec.name}`, '', spec.description, '', use];
}

/** A service's commands, each with what its spec says it does. */
function commandLines({spec, commands}: Part): string[] {
  const names = Object.keys(commands).sort();
  if (names.length === 0) return [];
  const listed = names.map(name => {
    const does = spec.commands[name] ?? '';
    return does === '' ? `- \`${name}\`` : `- \`${name}\`: ${does}`;
  });
  return ['', 'Its commands, on the PATH:', '', ...listed];
}
