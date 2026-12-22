/**
 * What a box gets of its services, as one tree, which its helper installs
 * at the layout's `fleet` as the box first starts (fleet-protocol's
 * layout, `TREE`): each service's client, `@fleet/<name>` made from its
 * schema, or its package, by the package's own name, linked, and what the
 * made clients import, in `node_modules`, none for a service whose spec says
 * how programs use another's; each service's own package, if it has one, in
 * `services/<name>`, its commands linked in `bin`; and the README, which
 * says what the box runs, its image, as the image was when the box was made,
 * and what it has and how a program uses it. A box's image is fixed when it
 * is made, and its services are those whose `call` it holds as it starts,
 * each as registered then, or last, a command the first's of them that has
 * it; its tree's digest is that of what it is made from, so a box whose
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
import type {Spec, Specs} from '../services/specs.ts';
import type {Store} from '../store.ts';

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

/** The tree of a box with `specs`, in that order, from `image`. */
export async function contentsOf(
  specs: readonly Spec[],
  image: BoxImage,
  {store, specs: all, runtime}: ContentsDeps,
): Promise<Contents> {
  // A command is the first service's that has it, in the order given.
  const linked = new Set<string>();
  const commands = (await Promise.all(specs.map(spec => all.bin(spec)))).map(
    bin =>
      Object.fromEntries(
        Object.entries(bin).filter(([command]) => {
          if (linked.has(command)) return false;
          linked.add(command);
          return true;
        }),
      ),
  );
  const clients = await Promise.all(specs.map(spec => clientOf(spec, all)));
  const taken = new Set<string>();
  for (const client of clients) {
    if (client.kind !== 'package') continue;
    // A package linked over another in node_modules would leave the other's
    // importers without it.
    if (
      client.name.startsWith(`${CLIENT_SCOPE}/`) ||
      taken.has(client.name) ||
      existsSync(join(store.path(runtime), TREE.modules, client.name))
    ) {
      throw new ConnectError(
        `fleet: ${client.name}, a service's client, is another package's name in the box's node_modules`,
        Code.FailedPrecondition,
      );
    }
    taken.add(client.name);
  }
  const digest = createHash('sha256')
    .update(
      JSON.stringify({
        generator: GENERATOR,
        runtime,
        image,
        services: specs.map(spec => [
          spec.name,
          spec.generated,
          spec.client,
          spec.package,
          spec.commands,
        ]),
      }),
    )
    .digest('hex');
  const readme = await readmeOf(image, specs, clients, commands, store);
  async function* entries(): AsyncGenerator<WriteEntry> {
    yield bytesEntry(TREE.readme, readme);
    yield* treeEntries(store.path(runtime));
    for (const [index, spec] of specs.entries()) {
      const client = clients[index] as Client;
      const at = posix.join(TREE.services, spec.name);
      if (client.kind !== 'none') {
        const modules = posix.join(TREE.modules, client.name);
        yield* client.kind === 'generated'
          ? treeEntries(store.path(spec.generated), modules)
          : [linkEntry(modules, posix.relative(posix.dirname(modules), at))];
      }
      if (spec.package === '') continue;
      const programs = new Set(Object.values(commands[index] ?? {}));
      for await (const entry of treeEntries(store.path(spec.package), at)) {
        // A command is made executable, whatever its mode where its server
        // installed it.
        yield programs.has(posix.relative(at, entry.name)) &&
        entry.type === 'file'
          ? {...entry, mode: entry.mode | 0o111}
          : entry;
      }
      for (const [command, path] of Object.entries(commands[index] ?? {})) {
        yield linkEntry(
          posix.join(TREE.bin, command),
          posix.join('..', at, path),
        );
      }
    }
  }
  return {digest, archive: () => writeTar(entries())};
}

/**
 * A service's client in the box's node_modules, by its name: made from its
 * schema, or its package; or none, for a service whose spec says how programs
 * use another's.
 */
type Client =
  | {readonly kind: 'generated' | 'package'; readonly name: string}
  | {readonly kind: 'none'};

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
 * The box's README: what it runs, its image, and what every box has, as the
 * compatibility check holds an image to; then what it has, and how a program
 * uses it, each service's part as its made client says it, or its spec, of a
 * package that is its client, or of another's, then its commands, each with
 * what its spec says it does.
 */
async function readmeOf(
  image: BoxImage,
  specs: readonly Spec[],
  clients: readonly Client[],
  commands: ReadonlyArray<Record<string, string>>,
  store: Store,
): Promise<string> {
  const layout = BOX_LAYOUT;
  const lines = [
    '# This box',
    '',
    `It runs the image \`${image.name}\`, \`${image.ref}\`${image.description === '' ? '.' : `: ${image.description}`}`,
    `Its programs run as root, with Node.js ${image.nodeVersion} at ${image.node}, and \`/bin/sh\`, \`kill\`, \`bash\` and \`tar\` on the PATH.`,
    '',
    ...(specs.length === 0
      ? ['This box has no services.']
      : [
          `Each service has a client in ${layout.modules}: \`@fleet/<name>\`, whose \`index.d.ts\` declares its methods and the plain objects each takes and gives, unless its part below names its own; a service's own package, if it has one, is in ${layout.services}/<name>. A program below ${layout.fleet} imports the clients by name; one elsewhere needs a \`node_modules\` above it that links them. Run programs with \`node\`:`,
          '',
          '```sh',
          `cat > ${layout.programs}/<task>.mjs <<'EOF'`,
          "import { <client> } from '@fleet/<name>'",
          'console.log(await <client>.<method>({ /* the request */ }))',
          'EOF',
          `node ${layout.programs}/<task>.mjs`,
          '```',
          '',
          'curl calls a method that answers once: `<package>.<Service>` as a heading below names it, `<Method>` capitalized, and the request JSON as protobuf maps it: fields in lower camel case, bytes in base64, 64-bit integers as strings, dates as RFC 3339.',
          '',
          '```sh',
          `curl -s --unix-socket ${layout.socket} -H 'content-type: application/json' -d '<request>' http://fleet/services/<name>/<package>.<Service>/<Method>`,
          '```',
          '',
          `The clients reach the gateway on this box's own socket, ${layout.socket}, which \`$${ADDRESS_VARIABLE}\` names for every program, as the box.`,
        ]),
  ];
  for (const [index, spec] of specs.entries()) {
    const client = clients[index] as Client;
    if (client.kind === 'generated') {
      lines.push(
        '',
        (
          await readFile(join(store.path(spec.generated), 'README.md'), 'utf8')
        ).trimEnd(),
      );
    } else {
      lines.push(
        '',
        `## ${spec.name}`,
        '',
        spec.description,
        '',
        client.kind === 'package'
          ? `Its client is its package, \`${client.name}\`, typed beside its code: ${spec.client}`
          : spec.client,
      );
    }
    const names = Object.keys(commands[index] ?? {}).sort();
    if (names.length > 0) {
      lines.push('', 'Its commands, on the PATH:', '');
      for (const name of names) {
        const does = spec.commands[name] ?? '';
        lines.push(`- \`${name}\`${does === '' ? '' : `: ${does}`}`);
      }
    }
  }
  return `${lines.join('\n')}\n`;
}
