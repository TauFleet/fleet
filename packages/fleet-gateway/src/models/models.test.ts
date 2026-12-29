import assert from 'node:assert/strict';
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import {stat} from 'node:fs/promises';
import type {AddressInfo} from 'node:net';
import {join} from 'node:path';
import {test} from 'node:test';
import {
  normalizeContext,
  type AssistantMessage,
  type Model,
  type SimpleStreamOptions,
} from '@earendil-works/pi-ai';
import {stream} from '@earendil-works/pi-ai/api/pi-messages';
import {builtinProviders} from '@earendil-works/pi-ai/providers/all';
import type {Fleet} from '@sleepymug/fleet';
import {HEADERS, type ModelFailure} from '@sleepymug/fleet-protocol/wire';
import type {Selectable} from 'kysely';
import type {Handle, UsageTable} from '../db/schema.ts';
import {echoService, recordsOf, until} from '../test.util.ts';
import {ADMIN, TestGateway, type TestGatewayOptions} from '../testing.ts';
import type {CustomProvider} from './providers.ts';

/**
 * How the fake answers a call in place of its `Hello`: with an error, its
 * status, headers and body; by dropping the connection before it answers; or
 * with an answer begun, these chunks streamed, then the connection dropped,
 * held open with nothing more said, or ended.
 */
type Scripted =
  | {status: number; headers?: Record<string, string>; body?: object}
  | {drop: true}
  | {chunks: object[]; then: 'drop' | 'hold' | 'end'};

/** A chunk of an OpenAI-compatible streamed answer, saying `text`. */
function saying(text: string, role = false): object {
  const delta = role ? {role: 'assistant', content: text} : {content: text};
  return {choices: [{index: 0, delta}]};
}

/**
 * A fake OpenAI-compatible server, as a custom provider is: each chat
 * completion answered `Hello`, streamed, with its usage, once `hold`, if set,
 * lets it go, unless `script` says otherwise for it, the first first; and
 * what it was asked, with each call's key and when it came.
 */
class FakeOpenAI {
  readonly asked: Array<{key: string; body: {model: string}; at: number}> = [];
  /** How the next calls are answered, the first first; then `Hello`. */
  readonly script: Scripted[] = [];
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
      at: Date.now(),
    });
    const scripted = this.script.shift();
    const chunk = (body: object): string =>
      `data: ${JSON.stringify({id: 'chat-1', object: 'chat.completion.chunk', created: 0, model: 'm1', ...body})}\n\n`;
    if (scripted !== undefined) {
      if ('drop' in scripted) {
        req.socket.destroy();
      } else if ('status' in scripted) {
        res.writeHead(scripted.status, {
          'content-type': 'application/json',
          ...scripted.headers,
        });
        res.end(JSON.stringify(scripted.body ?? {error: {message: 'failed'}}));
      } else {
        res.writeHead(200, {'content-type': 'text/event-stream'});
        for (const body of scripted.chunks) {
          res.write(chunk(body));
        }
        if (scripted.then === 'drop') {
          // Once what was written has reached the gateway.
          setTimeout(() => req.socket.destroy(), 50);
        } else if (scripted.then === 'end') {
          res.end();
        }
      }
      return;
    }
    this.answering++;
    this.most = Math.max(this.most, this.answering);
    try {
      await this.hold;
      res.writeHead(200, {'content-type': 'text/event-stream'});
      res.write(chunk(saying('Hel', true)));
      res.write(chunk(saying('lo')));
      res.write(
        chunk({choices: [{index: 0, delta: {}, finish_reason: 'stop'}]}),
      );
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
      lanes: options.lanes,
      // Waits short enough for a test, but as long as a test needs.
      retry: options.retry ?? {retries: 5, delayMs: 1, maxDelayMs: 1000},
      stallMs: options.stallMs ?? 2000,
      heartbeatMs: options.heartbeatMs,
    },
  });
  t.after(() => gateway.close());
  return {gateway, fake};
}

/**
 * Call `model` through the gateway, as pi-ai's own pi-messages client does,
 * through `fleet`'s endpoint, saying `headers`; `heard` is told each event
 * as the gateway sent it.
 */
async function call(
  fleet: Fleet,
  model: string,
  {
    headers = {},
    signal,
    heard,
  }: {
    headers?: Record<string, string>;
    signal?: AbortSignal;
    heard?: (event: {type: string; failure?: ModelFailure}) => void;
  } = {},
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
  const options: SimpleStreamOptions = {apiKey, fetch, headers};
  if (signal !== undefined) options.signal = signal;
  if (heard !== undefined) {
    options.onProviderStreamEvent = event => {
      heard(event as {type: string; failure?: ModelFailure});
    };
  }
  return await stream(described, context, options).result();
}

/**
 * A call that fails, as {@link call} makes it: how it ended, and why, as the
 * gateway said.
 */
async function failing(
  fleet: Fleet,
  model: string,
): Promise<{message: AssistantMessage; failure: ModelFailure | undefined}> {
  let failure: ModelFailure | undefined;
  const message = await call(fleet, model, {
    heard: event => {
      if (event.type === 'error') failure = event.failure;
    },
  });
  return {message, failure};
}

/** The text of a response. */
function textOf(message: AssistantMessage): string {
  return message.content
    .map(block => (block.type === 'text' ? block.text : ''))
    .join('');
}

/** The attempts whose usage the gateway kept, in order. */
async function usageOf(
  gateway: TestGateway,
): Promise<Array<Selectable<UsageTable>>> {
  const {usage} = recordsOf(gateway.gateway);
  const {handle} = usage as unknown as {handle: Handle};
  return await handle.selectFrom('usage').selectAll().execute();
}

test("pi-ai's own pi-messages client calls a custom provider through the gateway, on its socket and over TCP, for a run of a service its user serves, and the call's usage is kept with the run", async t => {
  const {gateway, fake} = await gatewayWith(t, {}, true);
  const ann = await gateway.client('ann');
  const echo = await ann.serve(await echoService());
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

  await until(async () => (await usageOf(gateway)).length === 2);
  const [first, second] = await usageOf(gateway);
  assert.deepEqual(
    {...first, at: undefined},
    {
      at: undefined,
      user: 'ann',
      box: null,
      run: 'echo/run-1',
      provider: 'local',
      model: 'm1',
      attempt: 1,
      ended: 'stop',
      input: 10,
      output: 2,
      cache_read: 0,
      cache_write: 0,
      cost: 0,
    },
  );
  assert.equal(second?.run, null);

  const mine = await ann.models.usage({since: new Date(0)});
  assert.deepEqual(mine, [
    {
      day: first?.at.slice(0, 10),
      user: 'ann',
      model: 'local/m1',
      attempts: 2,
      failed: 0,
      input: 20,
      output: 4,
      cacheRead: 0,
      cacheWrite: 0,
      cost: 0,
    },
  ]);
  assert.deepEqual(await gateway.fleet.models.usage({all: true}), mine);
  assert.deepEqual(await gateway.fleet.models.usage(), []);
});

test("a login is its caller's to answer: a box answers none of its owner's", async t => {
  const {gateway} = await gatewayWith(t);
  const box = await gateway.box({grant: ['fleet:call']});
  const guess = [
    "import {Fleet} from '@sleepymug/fleet'",
    'const fleet = await Fleet.connect()',
    "const guess = {login: '1', prompt: 1, value: 'sk-box'}",
    "await fleet.models.api.answer(guess).then(() => console.log('answered'), error => console.log(error.message))",
    'await fleet.close()',
  ].join('\n');
  let said = '';
  await gateway.fleet.models.login('local', 'api_key', {
    prompt: async () => {
      said = await box.run(guess);
      return 'sk-admin';
    },
    notify: () => {},
  });
  assert.match(said, /no login 1 is under way/u);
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

test("a provider's failure before any of its response reaches the caller is tried again, the caller told nothing of it: a server's error, a limit, after the wait it asked, an error in its stream, a dropped connection and a silence; each attempt has its usage", async t => {
  const {gateway, fake} = await gatewayWith(t, {stallMs: 300});
  const ann = await gateway.client('ann');
  fake.script.push(
    {status: 503, body: {error: {message: 'Service Unavailable'}}},
    {
      status: 429,
      headers: {'retry-after-ms': '400'},
      body: {error: {message: 'Rate limit reached', type: 'rate_limit_error'}},
    },
    // What Anthropic says mid-stream, its status long sent, as OpenAI's SDK
    // throws it, without one.
    {
      chunks: [{error: {message: 'Overloaded', type: 'overloaded_error'}}],
      then: 'end',
    },
    {drop: true},
    {chunks: [], then: 'hold'},
  );
  const heard: string[] = [];
  const said = await call(ann, 'local/m1', {
    heard: event => {
      heard.push(event.type);
    },
  });
  assert.equal(said.stopReason, 'stop', said.errorMessage);
  assert.equal(textOf(said), 'Hello');
  assert.equal(fake.asked.length, 6);
  assert.deepEqual(
    heard.filter(type => type === 'start' || type === 'error'),
    ['start'],
  );
  const [, limited, after] = fake.asked;
  assert.ok(
    (after?.at ?? 0) - (limited?.at ?? 0) >= 400,
    'the limit was waited out as its provider asked',
  );
  await until(async () => (await usageOf(gateway)).length === 6);
  assert.deepEqual(
    (await usageOf(gateway))
      .map(({attempt, ended}) => [attempt, ended])
      .sort(([a], [b]) => Number(a) - Number(b)),
    [
      [1, 'error'],
      [2, 'error'],
      [3, 'error'],
      [4, 'error'],
      [5, 'aborted'],
      [6, 'stop'],
    ],
  );
});

test('a failure trying again cannot mend ends the call at once, saying why, as the provider answered: its status, its reason, its request id', async t => {
  const {gateway, fake} = await gatewayWith(t);
  const ann = await gateway.client('ann');
  const cases: Array<[Scripted, Partial<ModelFailure>]> = [
    [
      {status: 401, headers: {'x-request-id': 'req-1'}},
      {code: 'unauthenticated', status: 401, requestId: 'req-1'},
    ],
    [{status: 403}, {code: 'permission_denied', status: 403}],
    [{status: 404}, {code: 'not_found', status: 404}],
    [
      {status: 400, body: {error: {message: 'messages: field required'}}},
      {code: 'invalid_argument', status: 400},
    ],
    [
      {
        status: 400,
        body: {
          error: {
            message:
              "This model's maximum context length is 32000 tokens. However, your messages resulted in 40000 tokens.",
            code: 'context_length_exceeded',
          },
        },
      },
      {code: 'invalid_argument', reason: 'context_overflow', status: 400},
    ],
    [
      {
        status: 429,
        body: {
          error: {
            message: 'You exceeded your current quota.',
            code: 'insufficient_quota',
          },
        },
      },
      {code: 'resource_exhausted', reason: 'quota', status: 429},
    ],
    [{status: 402}, {code: 'resource_exhausted', reason: 'quota', status: 402}],
    [
      {
        chunks: [{error: {message: 'The answer was withheld.'}}],
        then: 'end',
      },
      {code: 'unknown'},
    ],
  ];
  for (const [scripted, expected] of cases) {
    fake.script.push(scripted);
    const {message, failure} = await failing(ann, 'local/m1');
    assert.equal(message.stopReason, 'error');
    assert.deepEqual(failure, {...expected, retry: false, attempts: 1});
  }
  assert.equal(fake.asked.length, cases.length);
});

test("a provider's x-should-retry says whether trying again may mend its error, over its status", async t => {
  const {gateway, fake} = await gatewayWith(t);
  const ann = await gateway.client('ann');
  fake.script.push({status: 400, headers: {'x-should-retry': 'true'}});
  assert.equal(textOf(await call(ann, 'local/m1')), 'Hello');
  assert.equal(fake.asked.length, 2);

  fake.script.push({status: 503, headers: {'x-should-retry': 'false'}});
  const {failure} = await failing(ann, 'local/m1');
  assert.deepEqual(failure, {
    code: 'unavailable',
    status: 503,
    retry: false,
    attempts: 1,
  });
  assert.equal(fake.asked.length, 3);
});

test('the gateway gives a call up after the retries its policy says, or at once for a wait asked longer than its longest, and tells the caller not to try again', async t => {
  const {gateway, fake} = await gatewayWith(t, {
    retry: {retries: 2, delayMs: 1, maxDelayMs: 1000},
  });
  const ann = await gateway.client('ann');
  fake.script.push({status: 502}, {status: 502}, {status: 502});
  assert.deepEqual((await failing(ann, 'local/m1')).failure, {
    code: 'unavailable',
    status: 502,
    retry: false,
    attempts: 3,
  });
  assert.equal(fake.asked.length, 3);

  fake.script.push({
    status: 429,
    headers: {'retry-after': '120'},
    body: {error: {message: 'Rate limit reached'}},
  });
  assert.deepEqual((await failing(ann, 'local/m1')).failure, {
    code: 'resource_exhausted',
    status: 429,
    retryAfterMs: 120000,
    retry: false,
    attempts: 1,
  });
  assert.equal(fake.asked.length, 4);
});

test("once some of a response has reached the caller, a failure trying again may mend is the caller's to try again: a dropped connection, a silence", async t => {
  const {gateway, fake} = await gatewayWith(t, {stallMs: 300});
  const ann = await gateway.client('ann');
  fake.script.push(
    {chunks: [saying('Hel', true)], then: 'drop'},
    {chunks: [saying('Hel', true)], then: 'hold'},
  );
  const dropped = await failing(ann, 'local/m1');
  assert.equal(textOf(dropped.message), 'Hel');
  assert.deepEqual(dropped.failure, {
    code: 'unavailable',
    retry: true,
    attempts: 1,
  });
  const silent = await failing(ann, 'local/m1');
  assert.equal(textOf(silent.message), 'Hel');
  assert.deepEqual(silent.failure, {
    code: 'deadline_exceeded',
    retry: true,
    attempts: 1,
  });
  assert.equal(fake.asked.length, 2);
});

test("a call's stream says it is alive while it waits, for its lane and for its provider, though no event comes", async t => {
  const {gateway, fake} = await gatewayWith(t, {lanes: 1, heartbeatMs: 50});
  const ann = await gateway.client('ann');
  let release = (): void => {};
  fake.hold = new Promise(resolve => {
    release = resolve;
  });
  const {baseUrl, apiKey, fetch} = ann.models.endpoint;
  const gone = new AbortController();
  t.after(() => {
    gone.abort();
  });
  /** The heartbeats a call's stream says, the first three, and no event. */
  const heartbeats = async (): Promise<string> => {
    const response = await fetch(`${baseUrl}/messages`, {
      method: 'POST',
      headers: {authorization: `Bearer ${apiKey}`},
      body: JSON.stringify({
        model: 'local/m1',
        context: {messages: [{role: 'user', content: 'Hi', timestamp: 0}]},
      }),
      signal: gone.signal,
    });
    assert.equal(response.status, 200);
    const reader = response.body?.getReader();
    assert.ok(reader !== undefined);
    const decoder = new TextDecoder();
    let text = '';
    while ((text.match(/^:$/gmu) ?? []).length < 3) {
      const {done, value} = await reader.read();
      if (done) break;
      text += decoder.decode(value, {stream: true});
    }
    return text;
  };
  // The first waits for its provider, which holds it; the second for the lane.
  const first = heartbeats();
  await until(() => fake.asked.length === 1);
  const second = heartbeats();
  // Heartbeats alone, as many as were read, three at least.
  assert.match(await first, /^(?::\n\n){3,}$/u);
  assert.match(await second, /^(?::\n\n){3,}$/u);
  assert.equal(fake.asked.length, 1);
  gone.abort();
  release();
});

test('a caller gone while the gateway waits to try its call again ends its attempts', async t => {
  const {gateway, fake} = await gatewayWith(t);
  const ann = await gateway.client('ann');
  fake.script.push({
    status: 429,
    headers: {'retry-after-ms': '500'},
    body: {error: {message: 'Rate limit reached'}},
  });
  const gone = new AbortController();
  const called = call(ann, 'local/m1', {signal: gone.signal});
  await until(() => fake.asked.length === 1);
  gone.abort();
  assert.equal((await called).stopReason, 'aborted');
  await new Promise(resolve => setTimeout(resolve, 800));
  assert.equal(fake.asked.length, 1);
});

test("a box holding fleet:call calls a model as its owner, through the fleet SDK's endpoint, with the owner's credentials, which never enter the box, and the call's usage says the box", async t => {
  const {gateway, fake} = await gatewayWith(t);
  const box = await gateway.box({grant: ['fleet:call']});
  const said = JSON.parse(
    await box.run(
      [
        "import { Fleet } from '@sleepymug/fleet'",
        `import { normalizeContext } from ${JSON.stringify(import.meta.resolve('@earendil-works/pi-ai'))}`,
        `import { stream } from ${JSON.stringify(import.meta.resolve('@earendil-works/pi-ai/api/pi-messages'))}`,
        'const fleet = await Fleet.connect()',
        'const { baseUrl, apiKey, fetch } = fleet.models.endpoint',
        "const model = { id: 'local/m1', name: 'm1', api: 'pi-messages', provider: 'fleet', baseUrl, reasoning: false, input: ['text'], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 32000, maxTokens: 1000 }",
        "const context = normalizeContext({ messages: [{ role: 'user', content: 'Hi', timestamp: Date.now() }] })",
        'const message = await stream(model, context, { apiKey, fetch }).result()',
        'console.log(JSON.stringify({ models: (await fleet.models.list()).map(({ id }) => id), content: message.content }))',
        'await fleet.close()',
      ].join('\n'),
    ),
  ) as {models: string[]; content: AssistantMessage['content']};
  assert.ok(said.models.includes('local/m1'));
  assert.equal(textOf({content: said.content} as AssistantMessage), 'Hello');
  assert.equal(fake.asked.at(-1)?.key, 'Bearer sk-public');
  const [usage] = (await usageOf(gateway)).slice(-1);
  assert.equal(usage?.user, ADMIN);
  assert.equal(usage?.box, box.id);
});
