/**
 * A service's client, made from its schema, as the gateway puts it in each
 * box that has the service, `@fleet/<name>` in the box's node_modules:
 * - `index.d.ts` (./declarations.ts), whole in one file: one client for
 *   each of the protobuf services the service serves, named for it,
 *   `notes` for `notes.v1.Notes`, its methods taking and giving plain
 *   objects, and the types of those objects, each with its comments;
 * - `index.js`, which makes those clients with fleet-service-client from the
 *   schema, embedded, each calling the service by its name, as
 *   fleet-service-client's `serviceTransport` reaches it;
 * - `package.json` and `README.md`.
 * Nothing here reads or writes a file: the gateway puts the files where
 * they go.
 * @module @sleepymug/fleet-gateway/codegen/generate
 */

import {
  create,
  createFileRegistry,
  toBinary,
  type DescMethod,
  type DescService,
  type FileRegistry,
} from '@bufbuild/protobuf';
import {
  FileDescriptorSetSchema,
  type FileDescriptorSet,
} from '@bufbuild/protobuf/wkt';
import {safeIdentifier} from '@bufbuild/protoplugin';
import {messageOf} from '../util/error.ts';
import {comment, declarations, pascalCase} from './declarations.ts';

/** What the clients import. */
export const CLIENT_RUNTIME = '@sleepymug/fleet-service-client';

/** What a client is made from: a service's spec, as its server stages it. */
export interface ClientSpec {
  /**
   * The service's name, which its calls' path and its client's package are
   * named by.
   */
  name: string;
  /** What it is, and how a box's programs use it. */
  description: string;
  /** Its schema, with its comments, and every file it imports. */
  schema: FileDescriptorSet;
  /** The protobuf services it serves, by their full names. */
  services: readonly string[];
}

/** Where the client is in a box. */
export interface ClientPlace {
  /** The client's package name, `@fleet/<name>`. */
  package: string;
  /** Where the client is in the box, for the README to say. */
  dir: string;
}

/** A client made. */
export interface GeneratedClient {
  /** Each file, by its path in the client's package. */
  files: ReadonlyMap<string, string>;
  /** The service's part of the box's README, in Markdown. */
  readme: string;
}

/**
 * A schema that does not make a client: a file it imports missing, a service it
 * names not in it.
 */
export class SchemaError extends Error {}

/** Make a service's client. */
export function generateClient(
  spec: ClientSpec,
  place: ClientPlace,
): GeneratedClient {
  const services = servicesOf(spec);
  const names = clientNames(services);
  const heading = {
    package: place.package,
    name: spec.name,
    description: spec.description,
  };
  const manifest = {
    name: place.package,
    version: '0.0.0',
    description: spec.description,
    type: 'module',
    exports: {'.': {types: './index.d.ts', default: './index.js'}},
  };
  const readme = section(spec, services, names, place);
  const files = new Map([
    ['index.d.ts', declarations(heading, services, names)],
    ['index.js', script(spec, services, names, place)],
    ['package.json', `${JSON.stringify(manifest, null, 2)}\n`],
    ['README.md', readme],
  ]);
  return {files, readme};
}

/** The protobuf services a service serves, as its schema describes them. */
function servicesOf(spec: ClientSpec): DescService[] {
  const registry = registryOf(spec);
  const services = spec.services.map(name => {
    const service = registry.getService(name);
    if (service === undefined) {
      throw new SchemaError(
        `the schema of ${spec.name} has no service ${name}`,
      );
    }
    return service;
  });
  if (services.length === 0) {
    throw new SchemaError(`${spec.name} serves no protobuf service`);
  }
  return services;
}

function registryOf({name, schema}: ClientSpec): FileRegistry {
  try {
    return createFileRegistry(schema);
  } catch (error) {
    throw new SchemaError(
      `the schema of ${name} is not whole: ${messageOf(error)}`,
    );
  }
}

/**
 * `index.js`: the clients, made from the schema, embedded without its comments,
 * which the declarations carry.
 */
function script(
  spec: ClientSpec,
  services: readonly DescService[],
  names: ReadonlyMap<string, string>,
  place: ClientPlace,
): string {
  const schema = create(FileDescriptorSetSchema, {
    file: spec.schema.file.map(file => ({...file, sourceCodeInfo: undefined})),
  });
  const bytes = toBinary(FileDescriptorSetSchema, schema);
  const embedded = Buffer.from(bytes).toString('base64');
  const quotedName = JSON.stringify(spec.name);
  return [
    `// ${place.package}, made by fleet's gateway from the ${spec.name} service's schema:`,
    '// index.d.ts says what each method takes and gives.',
    `import { schema, serviceClient } from '${CLIENT_RUNTIME}'`,
    '',
    `const types = schema('${embedded}')`,
    '',
    ...services.map(
      service =>
        `export const ${names.get(service.typeName) as string} = serviceClient(types, '${service.typeName}', ${quotedName})`,
    ),
    '',
  ].join('\n');
}

/**
 * Each service's client's name: its own, in lower camel case, or, where two
 * services share it, its package's with it.
 */
function clientNames(services: readonly DescService[]): Map<string, string> {
  const counts = new Map<string, number>();
  for (const service of services) {
    counts.set(service.name, (counts.get(service.name) ?? 0) + 1);
  }
  return new Map(
    services.map(service => {
      const isItsOwn = counts.get(service.name) === 1;
      const name = isItsOwn ? service.name : pascalCase(service.typeName);
      return [service.typeName, safeIdentifier(camelCase(name))];
    }),
  );
}

/** A name in Pascal case, `NoteBook`, in lower camel case, `noteBook`. */
function camelCase(name: string): string {
  return name.replace(/^[A-Z]/u, letter => letter.toLowerCase());
}

/** The service's part of the box's README. */
function section(
  spec: ClientSpec,
  services: readonly DescService[],
  names: ReadonlyMap<string, string>,
  place: ClientPlace,
): string {
  const imported = services.map(service => names.get(service.typeName));
  const lines = [
    `## ${spec.name}`,
    '',
    spec.description,
    '',
    '```js',
    `import { ${imported.join(', ')} } from '${place.package}'`,
    '```',
    '',
    `Its methods, their messages and what they mean: ${place.dir}/index.d.ts.`,
  ];
  for (const service of services) {
    const name = names.get(service.typeName) as string;
    lines.push('', `### \`${name}\`: ${service.typeName}`);
    const about = paragraphs(service);
    if (about !== '') lines.push('', about);
    lines.push('', ...service.methods.map(method => methodLine(name, method)));
  }
  return `${lines.join('\n')}\n`;
}

/** A method of the client `name`, as the README lists it. */
function methodLine(name: string, method: DescMethod): string {
  const [first = ''] = paragraphs(method).split('\n');
  const does = first === '' ? '' : `: ${first}`;
  return `- \`${name}.${method.localName}(request)\`, ${shape(method)}${does}`;
}

function shape(method: DescMethod): string {
  switch (method.methodKind) {
    case 'unary':
      return `answers a \`${method.output.name}\``;
    case 'server_streaming':
      return `answers a stream of \`${method.output.name}\``;
    case 'client_streaming':
      return `takes a stream of \`${method.input.name}\`, answers a \`${method.output.name}\``;
    case 'bidi_streaming':
      return `takes a stream of \`${method.input.name}\`, answers a stream of \`${method.output.name}\``;
    default:
      throw new TypeError(
        `no method kind ${method.methodKind satisfies never}`,
      );
  }
}

/** A comment as Markdown paragraphs: its lines joined, its blank lines kept. */
function paragraphs(desc: DescService | DescMethod): string {
  return comment(desc).replace(/([^\n])\n(?!\n)/gu, '$1 ');
}
