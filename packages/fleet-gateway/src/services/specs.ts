/**
 * The services' specs, as their servers stage them: a service's name, what it
 * is, its schema, the protobuf services it serves, its package, if it has one,
 * what it adds to a box's environment, what each of the package's commands
 * does, for a service whose package is its client, how programs use it, and
 * its kind, which the protobuf services it serves are checked against.
 * Staging checks the spec, makes its client from its schema (../codegen/),
 * unless its package is its client, and keeps both, the client in the store,
 * under the spec's digest, which a server's tunnel names; the same spec staged
 * again is the one already kept. Specs outlast the gateway, so a server that
 * comes back after the gateway restarts finds its own.
 * @module @sleepymug/fleet-gateway/services/specs
 */

import {createHash} from 'node:crypto';
import {mkdir, readFile, rename, writeFile} from 'node:fs/promises';
import {dirname, join, posix} from 'node:path';
import {toBinary} from '@bufbuild/protobuf';
import {FileDescriptorSetSchema} from '@bufbuild/protobuf/wkt';
import {Code, ConnectError} from '@connectrpc/connect';
import {generateClient, GENERATOR, SchemaError} from '../codegen/index.ts';
import {
  ServiceKind,
  type StageServiceRequest,
} from '@sleepymug/fleet-protocol/gateway';
import {boxLayout, clientPackage} from '@sleepymug/fleet-protocol/layout';
import {SERVICE_NAME} from '@sleepymug/fleet-protocol/wire';
import type {Store} from '../store.ts';

/** A spec, as the gateway keeps it. */
export interface Spec {
  /** Its digest, which names it. */
  readonly digest: string;
  readonly name: string;
  readonly description: string;
  /** The protobuf services it serves. */
  readonly services: readonly string[];
  /** The digest of its package, in the store once uploaded; empty for none. */
  readonly package: string;
  readonly env: Readonly<Record<string, string>>;
  /**
   * What each of its package's commands does, in a sentence, by the command's
   * name.
   */
  readonly commands: Readonly<Record<string, string>>;
  /**
   * How a box's programs use its package, its client; empty for a client made
   * from its schema.
   */
  readonly client: string;
  /**
   * The digest of the client made from its schema, in the store; empty for a
   * package that is its client.
   */
  readonly generated: string;
  /**
   * Whether it is public, reached from every box and told the user each call
   * is of; else private, its server's user's alone.
   */
  readonly public: boolean;
  /** What the gateway does with it, beyond carrying its calls. */
  readonly kind: Kind;
}

/**
 * What the gateway does with a service, beyond carrying its calls: nothing,
 * for a plain one; list the agents of an arun backend, and carry their runs to
 * it; and run TAUs on a TAU runner, an arun backend too (../agents/).
 */
export type Kind = 'plain' | 'arun-backend' | 'tau-runner';

/** The protobuf services a service of each kind serves, at least. */
const NEEDS: Record<Kind, readonly string[]> = {
  plain: [],
  'arun-backend': ['arun.v1.Agents', 'arun.v1.Runs'],
  'tau-runner': ['arun.v1.Agents', 'arun.v1.Runs', 'tau.v1.Taus'],
};

const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/u;
const DIGEST = /^[0-9a-f]{64}$/u;
/** A package's name, as npm takes it, scoped or not. */
const PACKAGE_NAME = /^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/u;

/** The specs staged, kept in their folder and known by their digest. */
export class Specs {
  private readonly known = new Map<string, Spec>();

  constructor(
    private readonly dir: string,
    private readonly store: Store,
  ) {}

  /**
   * Check a spec, make its client, and keep both; the same spec staged again is
   * the one kept.
   */
  async stage(request: StageServiceRequest): Promise<Spec> {
    const {
      name,
      description,
      schema,
      services,
      package: pkg,
      env,
      commands,
      client,
      public: isPublic,
    } = request;
    const kind = kindOf(request.kind);
    if (!SERVICE_NAME.test(name)) {
      throw invalid(
        `${JSON.stringify(name)} is no service's name: lowercase letters, digits and hyphens, a letter first`,
      );
    }
    if (schema === undefined || schema.file.length === 0) {
      throw invalid(`${name} has no schema`);
    }
    if (services.length === 0) {
      throw invalid(`${name} serves no protobuf service`);
    }
    const missing = NEEDS[kind].filter(service => !services.includes(service));
    if (missing.length > 0) {
      throw invalid(
        `${name} does not serve ${missing.join(' and ')}, as a service of kind ${kind} does`,
      );
    }
    if (pkg !== '' && !DIGEST.test(pkg)) {
      throw invalid(`${JSON.stringify(pkg)} is no package's digest`);
    }
    if (client !== '' && pkg === '') {
      throw invalid(`${name}'s client is its package, and it has none`);
    }
    for (const key of Object.keys(env)) {
      if (!ENV_NAME.test(key)) {
        throw invalid(
          `${JSON.stringify(key)} is no environment variable's name`,
        );
      }
    }
    for (const command of Object.keys(commands)) {
      if (!isCommand(command)) {
        throw invalid(`${JSON.stringify(command)} is no command's name`);
      }
    }
    const sortedEnv = sorted(env);
    const sortedCommands = sorted(commands);
    const schemaBytes = toBinary(FileDescriptorSetSchema, schema);
    const digest = createHash('sha256')
      .update(
        JSON.stringify({
          name,
          description,
          services,
          package: pkg,
          env: sortedEnv,
          commands: sortedCommands,
          client,
          public: isPublic,
          kind,
          generator: GENERATOR,
        }),
      )
      .update(schemaBytes)
      .digest('hex');
    const kept = await this.get(digest);
    if (kept !== undefined) return kept;
    const layout = boxLayout();
    let generated = '';
    if (client === '') {
      try {
        const made = generateClient(
          {name, description, schema, services},
          {
            package: clientPackage(name),
            dir: posix.join(layout.modules, clientPackage(name)),
          },
        );
        generated = await this.store.make(async dir => {
          for (const [path, content] of made.files) {
            await mkdir(dirname(join(dir, path)), {recursive: true});
            await writeFile(join(dir, path), content);
          }
        });
      } catch (error) {
        if (error instanceof SchemaError) throw invalid(error.message);
        throw error;
      }
    }
    const spec: Spec = {
      digest,
      name,
      description,
      services: [...services],
      package: pkg,
      env: sortedEnv,
      commands: sortedCommands,
      client,
      generated,
      public: isPublic,
      kind,
    };
    await mkdir(this.dir, {recursive: true, mode: 0o700});
    await writeFile(join(this.dir, `${digest}.binpb`), schemaBytes);
    await writeFile(
      join(this.dir, `${digest}.json.new`),
      `${JSON.stringify(spec, null, 2)}\n`,
    );
    await rename(
      join(this.dir, `${digest}.json.new`),
      join(this.dir, `${digest}.json`),
    );
    this.known.set(digest, spec);
    return spec;
  }

  /**
   * The spec by its digest, staged now or before; undefined for one never
   * staged.
   */
  async get(digest: string): Promise<Spec | undefined> {
    if (!DIGEST.test(digest)) return undefined;
    const known = this.known.get(digest);
    if (known !== undefined) return known;
    try {
      const spec = JSON.parse(
        await readFile(join(this.dir, `${digest}.json`), 'utf8'),
      ) as Spec;
      // A spec kept by a gateway whose client is gone from the store is staged
      // again.
      if (spec.generated !== '' && !(await this.store.has(spec.generated))) {
        return undefined;
      }
      this.known.set(digest, spec);
      return spec;
    } catch {
      return undefined;
    }
  }

  /**
   * The name of a spec's package that is its client, as its package.json has
   * it; undefined for none, or one no package can have.
   */
  async clientName(spec: Spec): Promise<string | undefined> {
    if (spec.client === '' || !(await this.store.has(spec.package))) {
      return undefined;
    }
    const {name} = JSON.parse(
      await readFile(
        join(this.store.path(spec.package), 'package.json'),
        'utf8',
      ),
    ) as {name?: unknown};
    return typeof name === 'string' && PACKAGE_NAME.test(name)
      ? name
      : undefined;
  }

  /**
   * A spec's package's commands, each by its name, the path of its program in
   * the package, as its `bin` says.
   */
  async bin(spec: Spec): Promise<Record<string, string>> {
    if (spec.package === '' || !(await this.store.has(spec.package))) return {};
    const manifest = JSON.parse(
      await readFile(
        join(this.store.path(spec.package), 'package.json'),
        'utf8',
      ),
    ) as {name?: string; bin?: string | Record<string, string>};
    const bin =
      typeof manifest.bin === 'string'
        ? {
            [(manifest.name ?? spec.name).replace(/^@[^/]+\//u, '')]:
              manifest.bin,
          }
        : (manifest.bin ?? {});
    const commands: Record<string, string> = {};
    for (const [command, path] of Object.entries(bin)) {
      const inside = posix.normalize(path).replace(/^\.\//u, '');
      if (
        !isCommand(command) ||
        inside.startsWith('../') ||
        posix.isAbsolute(inside)
      ) {
        continue;
      }
      commands[command] = inside;
    }
    return commands;
  }
}

/** A service's kind, as a request says it. */
function kindOf(kind: ServiceKind): Kind {
  switch (kind) {
    case ServiceKind.PLAIN:
      return 'plain';
    case ServiceKind.ARUN_BACKEND:
      return 'arun-backend';
    case ServiceKind.TAU_RUNNER:
      return 'tau-runner';
    default:
      throw invalid(`${String(kind)} is no service's kind`);
  }
}

/** A name a command can have in a box's bin. */
function isCommand(name: string): boolean {
  return name !== '' && name !== '.' && name !== '..' && !name.includes('/');
}

function sorted(
  record: Readonly<Record<string, string>>,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(record).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  );
}

function invalid(message: string): ConnectError {
  return new ConnectError(`fleet: ${message}`, Code.InvalidArgument);
}
