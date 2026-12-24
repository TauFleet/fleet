/**
 * The services' specs, as their servers stage them: a service's name, what it
 * is, its schema, the protobuf services it serves, its package, if it has one,
 * what it adds to a box's environment, what each of the package's commands
 * does, and, for a service whose client is not made from its schema, how
 * programs use its client: its package, or, for one without, another's.
 * Staging checks the spec, makes its client from its schema (../codegen/),
 * unless the spec says how programs use another, and keeps both, the client
 * in the store, under the spec's digest, which a server's tunnel names; the
 * same spec staged again is the one already kept. Specs outlast the gateway,
 * so a server that comes back after the gateway restarts finds its own.
 * @module @sleepymug/fleet-gateway/services/specs
 */

import {createHash} from 'node:crypto';
import {mkdir, readFile, rename, writeFile} from 'node:fs/promises';
import {dirname, join, posix} from 'node:path';
import {toBinary} from '@bufbuild/protobuf';
import {
  FileDescriptorSetSchema,
  type FileDescriptorSet,
} from '@bufbuild/protobuf/wkt';
import {Code, ConnectError} from '@connectrpc/connect';
import {
  generateClient,
  GENERATOR,
  SchemaError,
  type ClientSpec,
} from '../codegen/index.ts';
import type {
  CapClass,
  StageServiceRequest,
} from '@sleepymug/fleet-protocol/gateway';
import {boxLayout, clientPackage} from '@sleepymug/fleet-protocol/layout';
import {CALL_CAP, SERVICE_NAME} from '@sleepymug/fleet-protocol/wire';
import {checkClasses, type CapClassSpec} from '../caps/caps.ts';
import type {Store} from '../store.ts';
import {compareText} from '../util/order.ts';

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
   * How a box's programs use its client: its package, or, for one without, the
   * client the sentence names; empty for a client made from its schema.
   */
  readonly client: string;
  /**
   * The digest of the client made from its schema, in the store; empty for a
   * spec that says how programs use another.
   */
  readonly generated: string;
  /**
   * Whether it is public, reached from every box and told the user each call
   * is of; else private, its server's user's alone.
   */
  readonly public: boolean;
  /** Its classes of caps, each once, by name, as declared. */
  readonly caps: readonly CapClassSpec[];
}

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
    const caps = request.caps.map(classOf);
    checkCaps(request.name, caps);
    check(request);
    const said: Said = {
      name: request.name,
      description: request.description,
      services: [...request.services],
      package: request.package,
      env: sorted(request.env),
      commands: sorted(request.commands),
      client: request.client,
      public: request.public,
      caps,
    };
    const schemaBytes = toBinary(FileDescriptorSetSchema, request.schema);
    const digest = digestOf(said, schemaBytes);
    const kept = await this.get(digest);
    if (kept !== undefined) return kept;
    const generated = said.client === '' ? await this.makeClient(request) : '';
    // Its fields in the order its file has them.
    const spec: Spec = {
      digest,
      name: said.name,
      description: said.description,
      services: said.services,
      package: said.package,
      env: said.env,
      commands: said.commands,
      client: said.client,
      generated,
      public: said.public,
      caps: said.caps,
    };
    await this.write(spec, schemaBytes);
    this.known.set(digest, spec);
    return spec;
  }

  /** A service's client, made from its schema, in the store, by its digest. */
  private async makeClient(spec: ClientSpec): Promise<string> {
    const name = clientPackage(spec.name);
    const place = {
      package: name,
      dir: posix.join(boxLayout().modules, name),
    };
    try {
      const {files} = generateClient(spec, place);
      return await this.store.make(dir => writeFiles(dir, files));
    } catch (error) {
      if (error instanceof SchemaError) throw invalid(error.message);
      throw error;
    }
  }

  /** Write a spec and its schema in the folder, the spec whole, or not. */
  private async write(spec: Spec, schemaBytes: Uint8Array): Promise<void> {
    const file = join(this.dir, `${spec.digest}.json`);
    await mkdir(this.dir, {recursive: true, mode: 0o700});
    await writeFile(join(this.dir, `${spec.digest}.binpb`), schemaBytes);
    await writeFile(`${file}.new`, `${JSON.stringify(spec, null, 2)}\n`);
    await rename(`${file}.new`, file);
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
    const {name} = await this.manifestOf(spec);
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
    const bin = binOf(await this.manifestOf(spec), spec.name);
    const commands: Record<string, string> = {};
    for (const [command, path] of Object.entries(bin)) {
      const inside = posix.normalize(path).replace(/^\.\//u, '');
      const isAbove = inside === '..' || inside.startsWith('../');
      const isInside = !isAbove && !posix.isAbsolute(inside);
      if (isCommand(command) && isInside) commands[command] = inside;
    }
    return commands;
  }

  /** The package.json of a spec's package, which the store has. */
  private async manifestOf(spec: Spec): Promise<Manifest> {
    const file = join(this.store.path(spec.package), 'package.json');
    return JSON.parse(await readFile(file, 'utf8')) as Manifest;
  }
}

/** What of a package.json is read, as it should be, not checked. */
interface Manifest {
  name?: string;
  bin?: string | Record<string, string>;
}

/** A package's `bin`, one program's alone by the package's name, unscoped. */
function binOf({name, bin}: Manifest, service: string): Record<string, string> {
  if (typeof bin !== 'string') return bin ?? {};
  return {[(name ?? service).replace(/^@[^/]+\//u, '')]: bin};
}

/** A spec as its request says it, without what the gateway adds. */
type Said = Omit<Spec, 'digest' | 'generated'>;

/** A spec's digest, its client's maker's version in it. */
function digestOf(said: Said, schemaBytes: Uint8Array): string {
  return createHash('sha256')
    .update(JSON.stringify({...said, generator: GENERATOR}))
    .update(schemaBytes)
    .digest('hex');
}

/** Refuse classes of caps that are none, or without the `call` it needs. */
function checkCaps(service: string, caps: readonly CapClassSpec[]): void {
  checkClasses(caps);
  const call = caps.find(({name}) => name === CALL_CAP);
  if (call?.defaults === undefined) {
    throw invalid(
      `${service} declares no singular class of caps ${CALL_CAP}, which the gateway checks, as the fleet SDK declares it`,
    );
  }
}

/** Refuse a request that says no spec. */
function check(
  request: StageServiceRequest,
): asserts request is StageServiceRequest & {schema: FileDescriptorSet} {
  const {name, schema, services, package: pkg, env, commands} = request;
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
  if (pkg !== '' && !DIGEST.test(pkg)) {
    throw invalid(`${JSON.stringify(pkg)} is no package's digest`);
  }
  const variable = Object.keys(env).find(key => !ENV_NAME.test(key));
  if (variable !== undefined) {
    throw invalid(
      `${JSON.stringify(variable)} is no environment variable's name`,
    );
  }
  const command = Object.keys(commands).find(key => !isCommand(key));
  if (command !== undefined) {
    throw invalid(`${JSON.stringify(command)} is no command's name`);
  }
}

/** Write `files` below `dir`, each by its path there. */
async function writeFiles(
  dir: string,
  files: ReadonlyMap<string, string>,
): Promise<void> {
  for (const [path, content] of files) {
    const file = join(dir, path);
    await mkdir(dirname(file), {recursive: true});
    await writeFile(file, content);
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
    Object.entries(record).sort(([a], [b]) => compareText(a, b)),
  );
}

function invalid(message: string): ConnectError {
  return new ConnectError(`fleet: ${message}`, Code.InvalidArgument);
}

/** A class of caps, as a spec declares it in protobuf. */
function classOf({name, description, kind}: CapClass): CapClassSpec {
  switch (kind.case) {
    case 'singular': {
      const {admin, user, box} = kind.value;
      return {name, description, defaults: {admin, user, box}};
    }
    case 'parameterized':
      return {name, description};
    default:
      throw invalid(
        `the class of caps ${name} says neither singular nor parameterized`,
      );
  }
}
