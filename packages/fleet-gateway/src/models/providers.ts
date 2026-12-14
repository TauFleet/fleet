/**
 * The custom providers the gateway's config file names, beside pi-ai's own:
 * each in pi's own shape for one, a provider of its `models.json`, as a local
 * OpenAI-compatible server, made a provider with pi-ai's `createProvider` and
 * the implementation of its API pi-ai has. Its credential is a user's own, or
 * the public one, as any provider's, logged in to with an API key; the key the
 * config says is the gateway's own, public.
 * @module @sleepymug/fleet-gateway/models/providers
 */

import {
  createProvider,
  envApiKeyAuth,
  type Api,
  type ApiKeyAuth,
  type Model,
  type Provider,
  type ProviderStreams,
} from '@earendil-works/pi-ai';
import {anthropicMessagesApi} from '@earendil-works/pi-ai/api/anthropic-messages.lazy';
import {azureOpenAIResponsesApi} from '@earendil-works/pi-ai/api/azure-openai-responses.lazy';
import {bedrockConverseStreamApi} from '@earendil-works/pi-ai/api/bedrock-converse-stream.lazy';
import {googleGenerativeAIApi} from '@earendil-works/pi-ai/api/google-generative-ai.lazy';
import {googleVertexApi} from '@earendil-works/pi-ai/api/google-vertex.lazy';
import {mistralConversationsApi} from '@earendil-works/pi-ai/api/mistral-conversations.lazy';
import {openAICodexResponsesApi} from '@earendil-works/pi-ai/api/openai-codex-responses.lazy';
import {openAICompletionsApi} from '@earendil-works/pi-ai/api/openai-completions.lazy';
import {openAIResponsesApi} from '@earendil-works/pi-ai/api/openai-responses.lazy';
import {piMessagesApi} from '@earendil-works/pi-ai/api/pi-messages.lazy';
import {fields, mapping, text} from '../util/shape.ts';

/** A custom provider, as pi's `models.json` has one. */
export interface CustomProvider {
  /** The API its models speak, unless a model says its own. */
  readonly api: string;
  /** Where it is, unless a model says where it is. */
  readonly baseUrl: string;
  /**
   * The key its calls say, the public credential, the gateway's own: an
   * environment variable's name, whose value it is if it has one, or the key
   * itself. Without it, its calls say a key a user, or an admin for every
   * user, logs in with.
   */
  readonly apiKey?: string;
  /** What its calls say besides, each model's own over them. */
  readonly headers?: Readonly<Record<string, string>>;
  /** Its API's compatibility settings, each model's own over them. */
  readonly compat?: Readonly<Record<string, unknown>>;
  /**
   * Its models, each pi-ai's `Model` in part: its `id`, and what it says of
   * the rest, as pi's `models.json` has it.
   */
  readonly models: readonly CustomModel[];
}

/** A custom provider's model, as pi's `models.json` has one. */
export interface CustomModel {
  readonly id: string;
  readonly [field: string]: unknown;
}

/** pi-ai's chat APIs, each by its id, its implementation loaded as needed. */
const APIS: Readonly<Record<string, () => ProviderStreams>> = {
  'anthropic-messages': anthropicMessagesApi,
  'azure-openai-responses': azureOpenAIResponsesApi,
  'bedrock-converse-stream': bedrockConverseStreamApi,
  'google-generative-ai': googleGenerativeAIApi,
  'google-vertex': googleVertexApi,
  'mistral-conversations': mistralConversationsApi,
  'openai-codex-responses': openAICodexResponsesApi,
  'openai-completions': openAICompletionsApi,
  'openai-responses': openAIResponsesApi,
  'pi-messages': piMessagesApi,
};

/** What a custom provider says, of pi's `models.json`. */
const PROVIDER_FIELDS = [
  'api',
  'baseUrl',
  'apiKey',
  'headers',
  'compat',
  'models',
];

/** What a custom provider's model says, of pi-ai's `Model`. */
const MODEL_FIELDS = [
  'id',
  'name',
  'api',
  'baseUrl',
  'reasoning',
  'input',
  'inputLimits',
  'cost',
  'headers',
  'thinkingLevelMap',
  'promptCache',
  'contextWindow',
  'maxTokens',
  'samplingParams',
  'samplingParamsByThinkingLevel',
  'compat',
];

/** What a model says nothing of is, as pi has it. */
function modelDefaults(): Omit<
  Model<Api>,
  'id' | 'name' | 'api' | 'provider' | 'baseUrl'
> {
  return {
    reasoning: false,
    input: ['text'],
    cost: {input: 0, output: 0, cacheRead: 0, cacheWrite: 0},
    contextWindow: 128000,
    maxTokens: 16384,
  };
}

/**
 * The custom providers `value` says, by name, as the config file has them at
 * `what`.
 * @throws when it says none rightly, saying where and why.
 */
export function readProviders(
  value: unknown,
  what: string,
): Record<string, CustomProvider> {
  const providers: Record<string, CustomProvider> = {};
  for (const [name, unread] of Object.entries(mapping(value, what))) {
    const at = `${what}.${name}`;
    if (!/^[a-z0-9][a-z0-9._-]*$/u.test(name)) {
      throw new Error(
        `${at}: a provider's name is lowercase letters, digits, ., _ and -`,
      );
    }
    const provider = fields(unread, at, PROVIDER_FIELDS);
    const api = apiOf(provider.api, `${at}.api`);
    if (!Array.isArray(provider.models) || provider.models.length === 0) {
      throw new Error(`${at}.models is a list of its models, not empty`);
    }
    providers[name] = {
      api,
      baseUrl: text(provider.baseUrl, `${at}.baseUrl`),
      ...(provider.apiKey === undefined
        ? {}
        : {apiKey: text(provider.apiKey, `${at}.apiKey`)}),
      ...(provider.headers === undefined
        ? {}
        : {headers: headersOf(provider.headers, `${at}.headers`)}),
      ...(provider.compat === undefined
        ? {}
        : {compat: mapping(provider.compat, `${at}.compat`)}),
      models: provider.models.map((model: unknown, index: number) => {
        const where = `${at}.models[${index}]`;
        const read = fields(model, where, MODEL_FIELDS);
        if (read.api !== undefined) apiOf(read.api, `${where}.api`);
        if (read.headers !== undefined) {
          headersOf(read.headers, `${where}.headers`);
        }
        return {...read, id: text(read.id, `${where}.id`)};
      }),
    };
  }
  return providers;
}

/** The provider `config` says, named `name`. */
export function customProvider(name: string, config: CustomProvider): Provider {
  const apis = new Set([
    config.api,
    ...config.models.map(
      model => (model.api as string | undefined) ?? config.api,
    ),
  ]);
  return createProvider({
    id: name,
    baseUrl: config.baseUrl,
    auth: {apiKey: keyAuth(name, config.apiKey)},
    models: config.models.map((given): Model<Api> => {
      const model = given as Partial<Model<Api>> & {id: string};
      const described: Model<Api> = {
        ...modelDefaults(),
        name: model.id,
        ...model,
        ...(config.compat === undefined && model.compat === undefined
          ? {}
          : {
              compat: {
                ...config.compat,
                ...(model.compat as Record<string, unknown> | undefined),
              },
            }),
        api: model.api ?? config.api,
        provider: name,
        baseUrl: model.baseUrl ?? config.baseUrl,
        ...(config.headers === undefined && model.headers === undefined
          ? {}
          : {headers: {...config.headers, ...model.headers}}),
      };
      return described;
    }),
    api: Object.fromEntries(
      [...apis].map(api => [api, (APIS[api] as () => ProviderStreams)()]),
    ),
  });
}

/**
 * A custom provider's API-key auth: a key stored wins, as pi-ai's standard
 * auth has it, then the config's, an environment variable's value, or the key
 * itself.
 */
function keyAuth(name: string, apiKey: string | undefined): ApiKeyAuth {
  const standard = envApiKeyAuth(
    `${name} API key`,
    apiKey === undefined ? [] : [apiKey],
  );
  return {
    ...standard,
    resolve: async input =>
      (await standard.resolve(input)) ??
      (apiKey === undefined || input.credential !== undefined
        ? undefined
        : {auth: {apiKey}, source: "the gateway's config"}),
  };
}

/** The API `value` names, one pi-ai implements. */
function apiOf(value: unknown, what: string): string {
  const api = text(value, what);
  if (!Object.hasOwn(APIS, api)) {
    throw new Error(
      `${what} is an API of pi-ai's, ${Object.keys(APIS).join(', ')}, not ${api}`,
    );
  }
  return api;
}

/** Headers, names and values each a string. */
function headersOf(value: unknown, what: string): Record<string, string> {
  const headers = mapping(value, what);
  for (const [name, header] of Object.entries(headers)) {
    if (typeof header !== 'string') {
      throw new Error(`${what}.${name} is a string`);
    }
  }
  return headers as Record<string, string>;
}
