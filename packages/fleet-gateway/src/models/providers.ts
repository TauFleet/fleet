/**
 * The providers the gateway's config file says, in pi's own shape, its
 * `models.json`'s: custom ones, beside pi-ai's own, as a local
 * OpenAI-compatible server, each made a provider with pi-ai's `createProvider`
 * and the implementation of its API pi-ai has, its credential a user's own, or
 * the public one, as any provider's, logged in to with an API key, the key the
 * config says the gateway's own, public; and overrides of the models of
 * pi-ai's own, each model's fields over its own, as pi's `modelOverrides`.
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
import type {Writable} from '../util/writable.ts';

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

/**
 * What the config says of a provider by its name: a custom provider, which has
 * its models; or overrides of the models of pi-ai's own provider of the name.
 */
export type ProviderConfig = CustomProvider | ProviderOverrides;

/**
 * Overrides of the models of pi-ai's own provider, as pi's `models.json` has
 * them.
 */
export interface ProviderOverrides {
  /** Each model's override, by its id, the provider's own. */
  readonly modelOverrides: Readonly<Record<string, ModelOverride>>;
}

/**
 * What an override says of a model, each field over the model's own, as pi's
 * `modelOverrides` merges it.
 */
export interface ModelOverride {
  readonly [field: string]: unknown;
}

/** Whether `config` is a custom provider's, which has its models. */
export function isCustom(config: ProviderConfig): config is CustomProvider {
  return 'models' in config;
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

/**
 * What an override of a model of pi-ai's own says, as pi's `modelOverrides`
 * has it.
 */
const OVERRIDE_FIELDS = [
  'name',
  'reasoning',
  'thinkingLevelMap',
  'input',
  'inputLimits',
  'cost',
  'promptCache',
  'contextWindow',
  'maxTokens',
  'samplingParams',
  'headers',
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
 * The providers `value` says, by name, as the config file has them at `what`:
 * one with `models` a custom provider; one without, `modelOverrides` alone,
 * of pi-ai's own provider of the name.
 * @throws when it says none rightly, saying where and why.
 */
export function readProviders(
  value: unknown,
  what: string,
): Record<string, ProviderConfig> {
  const providers: Record<string, ProviderConfig> = {};
  for (const [name, unread] of Object.entries(mapping(value, what))) {
    const at = `${what}.${name}`;
    if (!/^[a-z0-9][a-z0-9._-]*$/u.test(name)) {
      throw new Error(
        `${at}: a provider's name is lowercase letters, digits, ., _ and -`,
      );
    }
    const hasModels = mapping(unread, at).models !== undefined;
    providers[name] = hasModels
      ? readCustom(unread, at)
      : readOverrides(unread, at);
  }
  return providers;
}

/** A custom provider, as `value` says it. */
function readCustom(value: unknown, what: string): CustomProvider {
  const said = fields(value, what, PROVIDER_FIELDS);
  const api = apiOf(said.api, `${what}.api`);
  const {models} = said;
  if (!Array.isArray(models) || models.length === 0) {
    throw new Error(`${what}.models is a list of its models, not empty`);
  }
  const provider: Writable<Omit<CustomProvider, 'models'>> = {
    api,
    baseUrl: text(said.baseUrl, `${what}.baseUrl`),
  };
  if (said.apiKey !== undefined) {
    provider.apiKey = text(said.apiKey, `${what}.apiKey`);
  }
  if (said.headers !== undefined) {
    provider.headers = headersOf(said.headers, `${what}.headers`);
  }
  if (said.compat !== undefined) {
    provider.compat = mapping(said.compat, `${what}.compat`);
  }
  return {
    ...provider,
    models: models.map((model: unknown, index) =>
      readModel(model, `${what}.models[${index}]`),
    ),
  };
}

/** A custom provider's model, as `value` says it. */
function readModel(value: unknown, what: string): CustomModel {
  const said = fields(value, what, MODEL_FIELDS);
  if (said.api !== undefined) apiOf(said.api, `${what}.api`);
  if (said.headers !== undefined) headersOf(said.headers, `${what}.headers`);
  return {...said, id: text(said.id, `${what}.id`)};
}

/** Overrides of the models of pi-ai's own provider, as `value` says them. */
function readOverrides(value: unknown, what: string): ProviderOverrides {
  const {modelOverrides} = fields(value, what, ['modelOverrides']);
  if (modelOverrides === undefined) {
    throw new Error(
      `${what} says its models, a custom provider's, or modelOverrides, of pi-ai's own provider of the name`,
    );
  }
  const overrides: Record<string, ModelOverride> = {};
  for (const [id, override] of Object.entries(
    mapping(modelOverrides, `${what}.modelOverrides`),
  )) {
    const where = `${what}.modelOverrides.${id}`;
    const read = fields(override, where, OVERRIDE_FIELDS);
    for (const field of ['contextWindow', 'maxTokens']) {
      const size = read[field];
      if (
        size !== undefined &&
        (!Number.isSafeInteger(size) || (size as number) < 1)
      ) {
        throw new Error(`${where}.${field} is a whole number, at least 1`);
      }
    }
    if (read.headers !== undefined) headersOf(read.headers, `${where}.headers`);
    overrides[id] = read;
  }
  return {modelOverrides: overrides};
}

/**
 * pi-ai's own provider `base`, its models those `overrides` override, each by
 * its id, as pi's `modelOverrides` has it; the rest of it as it is.
 */
export function overridden(
  base: Provider,
  {modelOverrides}: ProviderOverrides,
): Provider {
  const override = <M extends {readonly id: string}>(model: M): M => {
    const given = modelOverrides[model.id];
    return given === undefined
      ? model
      : (applyOverride(model as unknown as Model<Api>, given) as unknown as M);
  };
  return new Proxy(base, {
    get(target, key) {
      if (key === 'getModels') {
        return () => target.getModels().map(override);
      }
      if (key === 'getAllModels' && target.getAllModels !== undefined) {
        return () =>
          target
            .getAllModels?.()
            .map(model =>
              model.type === undefined || model.type === 'chat'
                ? override(model)
                : model,
            );
      }
      const value: unknown = Reflect.get(target, key, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

/**
 * `model`, `given`'s fields over its own, as pi merges them: `cost`,
 * `thinkingLevelMap`, `promptCache`, `samplingParams` and `headers` key by key,
 * `inputLimits` and its images a level deeper, `compat` as {@link
 * mergedCompat} does, the rest whole.
 */
function applyOverride(model: Model<Api>, given: ModelOverride): Model<Api> {
  const own = model as unknown as Record<string, unknown>;
  const result: Record<string, unknown> = {...own};
  for (const [key, value] of Object.entries(given)) {
    if (value === undefined) continue;
    if (
      [
        'cost',
        'thinkingLevelMap',
        'promptCache',
        'samplingParams',
        'headers',
      ].includes(key)
    ) {
      result[key] = {...(own[key] as object | undefined), ...(value as object)};
    } else if (key === 'inputLimits') {
      result[key] = mergedLimits(own[key], value);
    } else if (key === 'compat') {
      result[key] = mergedCompat(model.compat, value);
    } else {
      result[key] = value;
    }
  }
  return result as unknown as Model<Api>;
}

/** A model's input limits, `over`'s over its own, its images a level deeper. */
function mergedLimits(own: unknown, over: unknown): unknown {
  const base = own as Record<string, unknown> | undefined;
  const given = over as Record<string, unknown>;
  const images = given.images as Record<string, unknown> | undefined;
  if (images === undefined) return {...base, ...given};
  const ownImages = base?.images as Record<string, unknown> | undefined;
  const merged: Record<string, unknown> = {...ownImages, ...images};
  if (images.resize !== undefined) {
    merged.resize = {
      ...(ownImages?.resize as object | undefined),
      ...(images.resize as object),
    };
  }
  return {...base, ...given, images: merged};
}

/**
 * A model's compatibility settings, `over`'s over its own, the routing and
 * chat template settings merged a level deeper, as pi merges them.
 */
function mergedCompat(
  own: Model<Api>['compat'],
  over: unknown,
): Model<Api>['compat'] {
  if (over === undefined) return own;
  const base = own as Record<string, unknown> | undefined;
  const given = over as Record<string, unknown>;
  const merged: Record<string, unknown> = {...base, ...given};
  for (const key of [
    'openRouterRouting',
    'vercelGatewayRouting',
    'chatTemplateKwargs',
    'chatTemplateArgs',
  ]) {
    const a = base?.[key];
    const b = given[key];
    if (
      (typeof a === 'object' && a !== null) ||
      (typeof b === 'object' && b !== null)
    ) {
      merged[key] = {
        ...(a as object | undefined),
        ...(b as object | undefined),
      };
    }
  }
  return merged as Model<Api>['compat'];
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
    models: config.models.map(model => customModel(name, config, model)),
    api: Object.fromEntries(
      [...apis].map(api => [api, (APIS[api] as () => ProviderStreams)()]),
    ),
  });
}

/**
 * The model `given` of the custom provider `name`, as pi-ai has it: what it
 * leaves out, its provider says, or the defaults; `compat` and `headers` key
 * by key.
 */
function customModel(
  name: string,
  config: CustomProvider,
  given: CustomModel,
): Model<Api> {
  const own = given as Partial<Model<Api>> & {id: string};
  const said = {...own};
  if (config.compat !== undefined || said.compat !== undefined) {
    said.compat = {
      ...config.compat,
      ...(said.compat as Record<string, unknown> | undefined),
    };
  }
  if (config.headers !== undefined || said.headers !== undefined) {
    said.headers = {...config.headers, ...said.headers};
  }
  return {
    ...modelDefaults(),
    name: said.id,
    ...said,
    api: said.api ?? config.api,
    provider: name,
    baseUrl: said.baseUrl ?? config.baseUrl,
  };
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
