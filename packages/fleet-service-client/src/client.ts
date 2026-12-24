/**
 * A service's client: each of a protobuf service's methods, taking and
 * giving plain objects (./plain.ts), calling the service as
 * `serviceTransport` reaches it (./transport.ts).
 * @module @sleepymug/fleet-service-client/client
 */

import {
  createFileRegistry,
  fromBinary,
  type DescMethod,
  type DescService,
  type Message,
  type Registry,
} from '@bufbuild/protobuf';
import {FileDescriptorSetSchema} from '@bufbuild/protobuf/wkt';
import {
  Code,
  ConnectError,
  createClient,
  type Transport,
} from '@connectrpc/connect';
import {toMessage, toPlain} from './plain.ts';
import {serviceTransport} from './transport.ts';

/** A call the service, or fleet, failed. */
export class CallError extends Error {
  constructor(
    message: string,
    /**
     * Why, as Connect names it: `'not_found'`, `'invalid_argument'`,
     * `'unavailable'`, and so on.
     */
    readonly code: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'CallError';
  }
}

/** A schema, as a client embeds it: a `FileDescriptorSet` in base64. */
export function schema(base64: string): Registry {
  return createFileRegistry(
    fromBinary(FileDescriptorSetSchema, Buffer.from(base64, 'base64')),
  );
}

/**
 * The protobuf service `typeName` of `registry`, of the service `name`: one
 * function a method, by its name in lower camel case.
 */
export function serviceClient(
  registry: Registry,
  typeName: string,
  name: string,
): Record<string, unknown> {
  const service = registry.getService(typeName);
  if (service === undefined) {
    throw new Error(`the schema has no service ${typeName}`);
  }
  const transport = serviceTransport(name);
  return Object.fromEntries(
    service.methods.map(method => [
      method.localName,
      methodOf(service, method, transport),
    ]),
  );
}

type Call = (request: unknown) => unknown;

function methodOf(
  service: DescService,
  method: DescMethod,
  transport: Transport,
): (request?: unknown) => unknown {
  const call = (
    createClient(service, transport) as unknown as Record<string, Call>
  )[method.localName] as Call;
  const name = `${service.name}.${method.name}`;
  const input = (request: unknown): Message =>
    toMessage(method.input, request ?? {}, `${name}'s request`);
  const output = (response: unknown): Record<string, unknown> =>
    toPlain(method.output, response as Message);
  const inputs = async function* (
    requests: Iterable<unknown> | AsyncIterable<unknown>,
  ) {
    for await (const request of requests) {
      yield input(request);
    }
  };
  switch (method.methodKind) {
    case 'unary':
      return async request =>
        output(await failing(async () => await call(input(request))));
    case 'client_streaming':
      return async requests =>
        output(
          await failing(
            async () => await call(inputs(requests as Iterable<unknown>)),
          ),
        );
    case 'server_streaming':
      return request =>
        outputs(() => call(input(request)) as AsyncIterable<unknown>, output);
    case 'bidi_streaming':
      return requests =>
        outputs(
          () =>
            call(
              inputs(requests as Iterable<unknown>),
            ) as AsyncIterable<unknown>,
          output,
        );
    default:
      throw new TypeError(
        `no method kind ${method.methodKind satisfies never}`,
      );
  }
}

async function* outputs(
  start: () => AsyncIterable<unknown>,
  output: (response: unknown) => Record<string, unknown>,
): AsyncGenerator<Record<string, unknown>> {
  try {
    for await (const response of start()) {
      yield output(response);
    }
  } catch (error) {
    throw callError(error);
  }
}

async function failing<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    throw callError(error);
  }
}

/**
 * A Connect error as a `CallError`, its code as Connect names it; anything
 * else, as a request that does not fit, as it is.
 */
function callError(error: unknown): unknown {
  if (!(error instanceof ConnectError)) return error;
  const name = Code[error.code] ?? 'Unknown';
  const code = name.replace(/[A-Z]/gu, (letter, at: number) => {
    const lower = letter.toLowerCase();
    return at === 0 ? lower : `_${lower}`;
  });
  return new CallError(error.rawMessage, code, {cause: error});
}
