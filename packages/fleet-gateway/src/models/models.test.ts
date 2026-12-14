import assert from 'node:assert/strict';
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import {readFile, stat} from 'node:fs/promises';
import type {AddressInfo} from 'node:net';
import {join} from 'node:path';
import {test} from 'node:test';
import {
  normalizeContext,
  type AssistantMessage,
  type Model,
} from '@earendil-works/pi-ai';
import {stream} from '@earendil-works/pi-ai/api/pi-messages';
import {builtinProviders} from '@earendil-works/pi-ai/providers/all';
import type {Fleet} from '@sleepymug/fleet';
import {HEADERS} from '@sleepymug/fleet-protocol/wire';
import {echoRoutes, echoSchema, until} from '../test.util.ts';
import {TestGateway, type TestGatewayOptions} from '../testing.ts';
import type {CustomProvider} from './providers.ts';

/**
 * A fake OpenAI-compatible server, as a custom provider is: each chat
 * completion answered `Hello`, streamed, with its usage, once `hold`, if set,
 * lets it go; and what it was asked, with each call's key.
 */
class FakeOpenAI {
  readonly asked: Array<{key: string; body: {model: string}}> = [];
  /** The calls answering now, and the most there ever were at once. */
  answering = 0;
  most = 0;
  /** What each call waits on before it answers, if set. */
  hold: Promise<void> | undefined;

  private constructor(readonly server: Server) {}

  static async open(): Promise<FakeOpenAI> {
    let fake: FakeOpenAI | undefined;
    const server = createServer((req, res) => {
      void fake?.answer(req, res);
    });
    fake = new FakeOpenAI(server);
    await new Promise<void>(resolve => {
      server.listen(0, '127.0.0.1', resolve);
    });
    return fake;
  }

  get url(): string {
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}/v1`;
  }

  close(): Promise<void> {
    this.server.closeAllConnections();
    return new Promise(resolve => {
      this.server.close(() => {
        resolve();
      });
    });
  }

  private async answer(
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<void> {
    const chunks: Buffer[] = [];
    for await (const chunk of req) {
      chunks.push(chunk as Buffer);
    }
    this.asked.push({
      key: String(req.headers.authorization ?? ''),
      body: JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
        model: string;
      },
    });
    this.answering++;
    this.most = Math.max(this.most, this.answering);
    try {
      await this.hold;
      res.writeHead(200, {'content-type': 'text/event-stream'});
      const chunk = (choice: object, more: object = {}): string =>
        `data: ${JSON.stringify({id: 'chat-1', object: 'chat.completion.chunk', created: 0, model: 'm1', choices: [choice], ...more})}\n\n`;
      res.write(chunk({index: 0, delta: {role: 'assistant', content: 'Hel'}}));
      res.write(chunk({index: 0, delta: {content: 'lo'}}));
      res.write(chunk({index: 0, delta: {}, finish_reason: 'stop'}));
      res.write(
        `data: ${JSON.stringify({id: 'chat-1', choices: [], usage: {prompt_tokens: 10, completion_tokens: 2, total_tokens: 12}})}\n\n`,
      );
      res.end('data: [DONE]\n\n');
    } finally {
      this.answering--;
    }
  }
}

/** A gateway with the fake as its provider `local`, its key public. */
async function gatewayWith(
  t: {after: (fn: () => Promise<void>) => void},
  options: TestGatewayOptions['models'] = {},
  tcp = false,
): Promise<{gateway: TestGateway; fake: FakeOpenAI}> {
  const fake = await FakeOpenAI.open();
  t.after(() => fake.close());
  const local: CustomProvider = {
    api: 'openai-completions',
    baseUrl: fake.url,
    apiKey: 'LOCAL_KEY',
    models: [{id: 'm1', name: 'Model One', contextWindow: 32000}],
  };
  const gateway = await TestGateway.open({
    tcp,
    models: {
      providers: {local, ...options.providers},
      env: {LOCAL_KEY: 'sk-public', ...options.env},
      ...(options.lanes === undefined ? {} : {lanes: options.lanes}),
    },
  });
  t.after(() => gateway.close());
  return {gateway, fake};
}

/**
 * Call `model` through the gateway, as pi-ai's own pi-messages client does,
 * through `fleet`'s endpoint, saying `headers`.
 */
async function call(
  fleet: Fleet,
  model: string,
  {
    headers = {},
    signal,
  }: {headers?: Record<string, string>; signal?: AbortSignal} = {},
): Promise<AssistantMessage> {
  const {baseUrl, apiKey, fetch} = fleet.models.endpoint;
  const described: Model<'pi-messages'> = {
    id: model,
    name: model,
    api: 'pi-messages',
    provider: 'fleet',
    baseUrl,
    reasoning: false,
    input: ['text'],
    cost: {input: 0, output: 0, cacheRead: 0, cacheWrite: 0},
    contextWindow: 32000,
    maxTokens: 1000,
  };
  const context = normalizeContext({
    messages: [{role: 'user', content: 'Hi', timestamp: Date.now()}],
  });
  return await stream(described, context, {
    apiKey,
    fetch,
    headers,
    ...(signal === undefined ? {} : {signal}),
  }).result();
}

/** The text of a response. */
function textOf(message: AssistantMessage): string {
  return message.content
    .map(block => (block.type === 'text' ? block.text : ''))
    .join('');
}

/** The usage the gateway logged, a record a call. */
async function usageOf(
  gateway: TestGateway,
): Promise<Array<Record<string, unknown>>> {
  const log = await readFile(join(gateway.paths.models, 'usage.jsonl'), 'utf8');
  return log
    .trim()
    .split('\n')
    .map(line => JSON.parse(line) as Record<string, unknown>);
}

test("pi-ai's own pi-messages client calls a custom provider through the gateway, on its socket and over TCP, for a run of a service its user serves, and the call's usage is logged with the run", async t => {
  const {gateway, fake} = await gatewayWith(t, {}, true);
  const ann = await gateway.client('ann');
  const {schema, Echo} = await echoSchema(gateway.dir);
  const echo = await ann.serve({
    name: 'echo',
    description: 'Echoes.',
    schema,
    services: [Echo],
    routes: echoRoutes(Echo),
  });
  t.after(() => {
    echo.close();
  });

  const said = await call(ann, 'local/m1', {
    headers: {[HEADERS.run]: 'echo/run-1'},
  });
  assert.equal(said.stopReason, 'stop', said.errorMessage);
  assert.equal(textOf(said), 'Hello');
  assert.equal(said.usage.input, 10);
  assert.equal(said.usage.output, 2);
  assert.equal(fake.asked.at(-1)?.key, 'Bearer sk-public');
  assert.equal(fake.asked.at(-1)?.body.model, 'm1');

  const overTcp = await gateway.client('ann', {address: gateway.tcp});
  const again = await call(overTcp, 'local/m1');
  assert.equal(textOf(again), 'Hello');

  await until(
    async () => (await usageOf(gateway).catch(() => [])).length === 2,
  );
  const [first, second] = await usageOf(gateway);
  assert.deepEqual(
    {...first, at: undefined, usage: undefined},
    {
      at: undefined,
      user: 'ann',
      run: 'echo/run-1',
      provider: 'local',
      model: 'm1',
      ended: 'stop',
      usage: undefined,
    },
  );
  assert.equal((first?.usage as {input: number}).input, 10);
  assert.equal((first?.usage as {output: number}).output, 2);
  assert.equal(second?.run, undefined);
  assert.equal(
    (await stat(join(gateway.paths.models, 'usage.jsonl'))).mode & 0o777,
    0o600,
  );
});

test("a user's calls use its own credential for a provider, else the public one; a login relayed through Models.Login stores it, and a logout drops it", async t => {
  const {gateway, fake} = await gatewayWith(t, {
    providers: {
      bare: {
        api: 'openai-completions',
        baseUrl: 'http://127.0.0.1:9/v1',
        models: [{id: 'm2'}],
      },
    },
  });
  const ann = await gateway.client('ann');
  const bob = await gateway.client('bob');

  const credentialOf = async (fleet: Fleet, name: string) =>
    (await fleet.models.providers()).find(provider => provider.name === name)
      ?.credential;
  assert.equal(await credentialOf(ann, 'local'), 'public');
  assert.equal(await credentialOf(ann, 'bare'), 'none');
  assert.deepEqual(
    (await ann.models.list())
      .filter(({id}) => id.startsWith('local/') || id.startsWith('bare/'))
      .map(({id, description}) => [
        id,
        description.name,
        description.contextWindow,
      ]),
    [['local/m1', 'Model One', 32000]],
  );

  const asked: unknown[] = [];
  const stored = await ann.models.login('local', 'api_key', {
    prompt: async prompt => {
      asked.push({type: prompt.type, message: prompt.message});
      return 'sk-ann';
    },
    notify: () => {},
  });
  assert.deepEqual(stored, {
    provider: 'local',
    method: 'api_key',
    public: false,
  });
  assert.deepEqual(asked, [{type: 'secret', message: 'Enter local API key'}]);
  assert.equal(await credentialOf(ann, 'local'), 'own');
  assert.equal(await credentialOf(bob, 'local'), 'public');
  assert.equal(
    (await stat(join(gateway.paths.models, 'credentials', 'users', 'ann.json')))
      .mode & 0o777,
    0o600,
  );

  assert.equal(textOf(await call(ann, 'local/m1')), 'Hello');
  assert.equal(fake.asked.at(-1)?.key, 'Bearer sk-ann');
  assert.equal(textOf(await call(bob, 'local/m1')), 'Hello');
  assert.equal(fake.asked.at(-1)?.key, 'Bearer sk-public');

  await ann.models.logout('local');
  assert.equal(await credentialOf(ann, 'local'), 'public');
  assert.equal(textOf(await call(ann, 'local/m1')), 'Hello');
  assert.equal(fake.asked.at(-1)?.key, 'Bearer sk-public');

  // The admin sets the public credential of a provider that had none.
  await gateway.fleet.models.login(
    'bare',
    'api_key',
    {prompt: async () => 'sk-admin', notify: () => {}},
    {public: true},
  );
  assert.equal(await credentialOf(bob, 'bare'), 'public');
  assert.ok((await bob.models.list()).some(({id}) => id === 'bare/m2'));
  await gateway.fleet.models.logout('bare', {public: true});
  assert.equal(await credentialOf(bob, 'bare'), 'none');
});

test('calls hold a lane each while their responses stream, one pool of every user, first come first served; a call given up while it waits takes none', async t => {
  const {gateway, fake} = await gatewayWith(t, {lanes: 1});
  const ann = await gateway.client('ann');
  const bob = await gateway.client('bob');
  let release = (): void => {};
  fake.hold = new Promise(resolve => {
    release = resolve;
  });

  const first = call(ann, 'local/m1');
  await until(() => fake.asked.length === 1);
  const second = call(bob, 'local/m1');
  const givingUp = new AbortController();
  const third = call(ann, 'local/m1', {signal: givingUp.signal});
  // Time enough for a call to reach the fake, were it let.
  await new Promise(resolve => setTimeout(resolve, 200));
  givingUp.abort();
  assert.equal((await third).stopReason, 'aborted');

  release();
  assert.equal(textOf(await first), 'Hello');
  assert.equal(textOf(await second), 'Hello');
  assert.equal(fake.most, 1);
  assert.equal(fake.asked.length, 2);
});

test("the config's modelOverrides change pi-ai's own models, each field over the model's own, as pi merges them, the others of the provider as pi-ai has them", async t => {
  const [first, second] =
    builtinProviders()
      .find(({id}) => id === 'openai')
      ?.getModels() ?? [];
  assert.ok(first !== undefined && second !== undefined);
  const {gateway} = await gatewayWith(t, {
    providers: {
      openai: {
        modelOverrides: {
          [first.id]: {
            name: 'Long',
            contextWindow: 1000000,
            cost: {input: 99},
            compat: {supportsDeveloperRole: false},
          },
        },
      },
    },
    env: {OPENAI_API_KEY: 'sk-public'},
  });
  const listed = new Map(
    (await gateway.fleet.models.list()).map(({id, description}) => [
      id,
      description,
    ]),
  );
  const long = listed.get(`openai/${first.id}`);
  assert.deepEqual(
    [long?.name, long?.contextWindow, long?.maxTokens],
    ['Long', 1000000, first.maxTokens],
  );
  assert.deepEqual(long?.cost, {...first.cost, input: 99});
  assert.equal(
    (long?.compat as Record<string, unknown> | undefined)
      ?.supportsDeveloperRole,
    false,
  );
  const other = listed.get(`openai/${second.id}`);
  assert.deepEqual(
    [other?.name, other?.contextWindow],
    [second.name, second.contextWindow],
  );
});
