/**
 * The gateway's models (docs/fleet-gateway/models.md): pi-ai, run in the
 * gateway, with pi-ai's own providers and the custom ones its config names
 * (./providers.ts), and the credentials it keeps (./credentials.ts), each
 * user's own and the public ones, which a holder of `fleet:credentials.public`
 * sets, or which the gateway's own environment gives, as pi-ai's ambient
 * auth. Each scope, the public one and each user's, is a pi-ai `Models`
 * collection of its own, on its own
 * credentials: the public one sees the gateway's environment, a user's none.
 * A call made by a user uses its own credential for the model's provider,
 * else the public one: it goes to the collection of the scope whose
 * credential it uses, each attempt at its provider holding a lane
 * (./lanes.ts) while it runs, and having its usage logged (./usage.ts); one
 * that fails before any of its response reaches the caller is tried again,
 * as the retry policy says (./retries.ts), by why it failed (./failure.ts).
 * @module @sleepymug/fleet-gateway/models/models
 */

import {randomUUID} from 'node:crypto';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {dirname, join} from 'node:path';
import {Code, ConnectError} from '@connectrpc/connect';
import {
  createModels,
  defaultProviderAuthContext,
  type Api,
  type AssistantMessage,
  type AssistantMessageEvent,
  type AuthContext,
  type AuthInteraction,
  type AuthType,
  type Context,
  type Model,
  type MutableModels,
  type ProviderResponse,
  type SimpleStreamOptions,
} from '@earendil-works/pi-ai';
import {builtinProviders} from '@earendil-works/pi-ai/providers/all';
import {
  MODELS_HEARTBEAT_MS,
  SERVICE_NAME,
  type ModelFailure,
} from '@sleepymug/fleet-protocol/wire';
import type {Principal, User} from '../auth/principal.ts';
import type {Platform} from '../platform.ts';
import {messageOf} from '../util/error.ts';
import {FileCredentials} from './credentials.ts';
import {classify} from './failure.ts';
import {Lanes} from './lanes.ts';
import {
  customProvider,
  isCustom,
  overridden,
  type ProviderConfig,
} from './providers.ts';
import {
  DEFAULT_RETRY,
  DEFAULT_STALL_MS,
  type RetryPolicy,
  waitOf,
} from './retries.ts';
import {UsageLog} from './usage.ts';

/** What the gateway's models are, beyond pi-ai's own providers. */
export interface ModelsOptions {
  /**
   * The providers, by name, as the gateway's config says them: custom ones,
   * beside pi-ai's own, one of a name of pi-ai's taking its place; and
   * overrides of the models of pi-ai's own provider of a name.
   */
  readonly providers?: Readonly<Record<string, ProviderConfig>>;
  /**
   * How many calls run at once, at most, of every user, a whole number of at
   * least 1; any number without it.
   */
  readonly lanes?: number;
  /**
   * How a call is tried again while none of its response has reached its
   * caller; {@link DEFAULT_RETRY} without it.
   */
  readonly retry?: RetryPolicy;
  /**
   * How long, in ms, a response falls silent before it is given up; {@link
   * DEFAULT_STALL_MS} without it.
   */
  readonly stallMs?: number;
  /**
   * How often, in ms, a call's stream says it is alive; {@link
   * MODELS_HEARTBEAT_MS}, as the wire has it, without it, which a test
   * shortens.
   */
  readonly heartbeatMs?: number;
  /**
   * The gateway's own environment, whose credentials, pi-ai's ambient auth,
   * are public: by default its process's.
   */
  readonly ambient?: AuthContext;
}

/**
 * An event of a call's response, as the gateway sends it on: pi-ai's, the
 * `error` that ends a call that failed saying why, as the wire has it.
 */
export type CallEvent =
  | Exclude<AssistantMessageEvent, {type: 'error'}>
  | (Extract<AssistantMessageEvent, {type: 'error'}> & {
      readonly failure: ModelFailure;
    });

/** Whose credential a user's calls of a provider use. */
export type CredentialSource = 'own' | 'public' | 'none';

/** A provider, as the gateway offers it to a user. */
export interface ProviderInfo {
  /** Its id, which its models' ids begin with. */
  readonly name: string;
  /** What pi-ai calls it, for a person. */
  readonly title: string;
  /** The ways its credentials are had, as pi-ai has them. */
  readonly auth: readonly AuthOption[];
  readonly credential: CredentialSource;
}

/** A way a provider's credential is had. */
export interface AuthOption {
  readonly method: AuthType;
  /** pi-ai's name for it. */
  readonly name: string;
  /** What a choice of it is labelled, if pi-ai labels it. */
  readonly loginLabel?: string;
  /** Whether one logs in by it. */
  readonly login: boolean;
}

/** A model a user can use now, by its id as a call names it. */
export interface ModelInfo {
  /** `<provider>/<id>`. */
  readonly id: string;
  /** pi-ai's description of it. */
  readonly model: Model<Api>;
}

/** A call of a model, as pi-ai's pi-messages client sends one. */
export interface MessagesRequest {
  /** `<provider>/<id>`. */
  readonly model: string;
  /** The conversation, as pi-ai normalizes it. */
  readonly context: Context;
  /** What the client asks of the response. */
  readonly options: Pick<
    SimpleStreamOptions,
    | 'temperature'
    | 'maxTokens'
    | 'reasoning'
    | 'cacheRetention'
    | 'sessionId'
    | 'toolChoice'
  >;
}

/** A scope's credentials, and the collection that calls with them. */
interface Scope {
  readonly credentials: FileCredentials;
  readonly models: MutableModels;
}

/** No environment: a user's scope sees none of the gateway's. */
const NO_AMBIENT: AuthContext = {
  env: async () => undefined,
  fileExists: async () => false,
};

/** The gateway's models, as its surface asks of them. */
export class GatewayModels {
  /** How often, in ms, a call's stream says it is alive. */
  readonly heartbeatMs: number;
  private readonly lanes: Lanes;
  private readonly retry: RetryPolicy;
  private readonly stallMs: number;
  private readonly usage: UsageLog;
  private readonly ambient: AuthContext;
  private publicScope: Scope | undefined;
  private readonly users = new Map<string, Scope>();
  private device: Promise<string> | undefined;

  /**
   * @param dir - where they keep their things in the gateway's home.
   * @param serves - whether user `user` serves service `service` now, which
   *     a call's run must be of.
   */
  constructor(
    private readonly dir: string,
    private readonly platform: Platform,
    private readonly options: ModelsOptions,
    private readonly serves: (service: string, user: string) => boolean,
  ) {
    const own = new Set(builtinProviders().map(({id}) => id));
    for (const [name, config] of Object.entries(options.providers ?? {})) {
      if (!isCustom(config) && !own.has(name)) {
        throw new Error(
          `fleet: providers.${name} overrides models of pi-ai's provider ${name}, which pi-ai has none of`,
        );
      }
    }
    this.lanes = new Lanes(options.lanes);
    this.retry = options.retry ?? DEFAULT_RETRY;
    this.stallMs = options.stallMs ?? DEFAULT_STALL_MS;
    this.heartbeatMs = options.heartbeatMs ?? MODELS_HEARTBEAT_MS;
    this.usage = new UsageLog(join(dir, 'usage.jsonl'));
    this.ambient = options.ambient ?? defaultProviderAuthContext();
  }

  /** Every provider, by name, and whose credential `by`'s calls of it use. */
  async providers(by: User): Promise<ProviderInfo[]> {
    const providers = [...this.scope().models.getProviders()].sort((a, b) =>
      a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
    );
    return await Promise.all(
      providers.map(async ({id, name, auth}) => ({
        name: id,
        title: name,
        auth: [
          ...(auth.apiKey === undefined
            ? []
            : [
                {
                  method: 'api_key' as const,
                  name: auth.apiKey.name,
                  login: auth.apiKey.login !== undefined,
                },
              ]),
          ...(auth.oauth === undefined
            ? []
            : [
                {
                  method: 'oauth' as const,
                  name: auth.oauth.name,
                  ...(auth.oauth.loginLabel === undefined
                    ? {}
                    : {loginLabel: auth.oauth.loginLabel}),
                  login: true,
                },
              ]),
        ],
        credential: await this.sourceOf(id, by),
      })),
    );
  }

  /**
   * The models `by` can use now, of each provider it has a credential for,
   * by provider, then by id.
   */
  async list(by: User): Promise<ModelInfo[]> {
    const providers = await this.providers(by);
    const lists = await Promise.all(
      providers.map(async ({name, credential}) => {
        if (credential === 'none') return [];
        try {
          const available = await this.scope(
            credential === 'own' ? by.id : undefined,
          ).models.getAvailable(name);
          return available
            .map(model => ({id: `${name}/${model.id}`, model}))
            .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
        } catch (error) {
          this.platform.log(
            `cannot list the models of ${name} for ${by.id}: ${messageOf(error)}`,
          );
          return [];
        }
      }),
    );
    return lists.flat();
  }

  /**
   * Log `by` in to `provider` with pi-ai's login of it, `interaction` relaying
   * what it tells and asks, and keep the credential it gives: `by`'s own, or
   * the public one, which only a holder of `fleet:credentials.public` is let
   * set, as its route checks.
   */
  async login(
    by: User,
    provider: string,
    method: AuthType,
    interaction: AuthInteraction,
    isPublic: boolean,
  ): Promise<void> {
    const {models} = this.scope(isPublic ? undefined : by.id);
    const found = models.getProvider(provider);
    if (found === undefined) throw noProvider(provider);
    const auth = method === 'oauth' ? found.auth.oauth : found.auth.apiKey;
    if (auth?.login === undefined) {
      throw new ConnectError(
        `fleet: ${provider} takes no ${method === 'oauth' ? 'OAuth' : 'API key'} login`,
        Code.FailedPrecondition,
      );
    }
    const deviceId = await this.deviceId();
    try {
      await models.login(provider, method, interaction, {
        getDeviceId: () => deviceId,
      });
    } catch (error) {
      if (interaction.signal?.aborted === true) {
        throw new ConnectError('fleet: the login was cancelled', Code.Canceled);
      }
      throw new ConnectError(
        `fleet: the login of ${provider} failed: ${messageOf(error)}`,
        Code.Unknown,
      );
    }
    this.platform.log(
      isPublic
        ? `${by.id} set the public credential of ${provider}`
        : `${by.id} logged in to ${provider}`,
    );
  }

  /**
   * Drop `by`'s own credential for `provider`, or the public one, which only
   * a holder of `fleet:credentials.public` is let drop, as its route checks.
   */
  async logout(by: User, provider: string, isPublic: boolean): Promise<void> {
    const {models} = this.scope(isPublic ? undefined : by.id);
    if (models.getProvider(provider) === undefined) throw noProvider(provider);
    await models.logout(provider);
    this.platform.log(
      isPublic
        ? `${by.id} dropped the public credential of ${provider}`
        : `${by.id} logged out of ${provider}`,
    );
  }

  /**
   * Call a model for `by`, with its own credential for its provider, else the
   * public one, for `run`, if it names one, which must be of a service `by`
   * serves; `signal` gives it up. Refused at once, before any attempt, if it
   * cannot be made; else its attempts at the provider, as {@link attempts}
   * makes them.
   * @returns the response's events, the last `done` or `error`, which says
   *     why it failed; none more once `signal` gives the call up.
   */
  async call(
    by: Principal,
    {model: id, context, options}: MessagesRequest,
    {run, signal}: {run?: string; signal: AbortSignal},
  ): Promise<AsyncIterable<CallEvent>> {
    if (run !== undefined) this.checkRun(run, by);
    const slash = id.indexOf('/');
    const provider = slash > 0 ? id.slice(0, slash) : '';
    if (this.scope().models.getProvider(provider) === undefined) {
      throw new ConnectError(
        `fleet: no model ${id}: a model is <provider>/<id>, of a provider the gateway offers`,
        Code.NotFound,
      );
    }
    const source = await this.sourceOf(provider, by);
    if (source === 'none') {
      throw new ConnectError(
        `fleet: ${by.id} has no credential for ${provider}, of its own or public: log in with \`fleet models login ${provider}\``,
        Code.FailedPrecondition,
      );
    }
    const {models} = this.scope(source === 'own' ? by.id : undefined);
    const model = models.getModel(provider, id.slice(slash + 1));
    if (model === undefined) {
      throw new ConnectError(
        `fleet: ${provider} has no model ${id}`,
        Code.NotFound,
      );
    }
    return this.attempts({
      by,
      ...(run === undefined ? {} : {run}),
      provider,
      models,
      model,
      context,
      options,
      signal,
    });
  }

  /**
   * A call's attempts at its provider, one after another, as its caller is
   * sent them: an attempt that fails before any of its response reaches the
   * caller, as one that trying again may mend, is tried again, as the retry
   * policy says, if it says to, after its wait, the caller told nothing of
   * it; else the call ends with its failure, which says whether the caller
   * may try again, only for one some of whose response had reached it.
   */
  private async *attempts(call: Call): AsyncGenerator<CallEvent> {
    const name = `${call.provider}/${call.model.id}`;
    for (let attempt = 1; ; attempt++) {
      let failed: Failed | undefined;
      try {
        failed = yield* this.attempt(call, attempt);
      } catch (error) {
        if (call.signal.aborted) return;
        this.platform.log(
          `a call of ${name} for ${call.by.id} failed: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`,
        );
        yield {
          type: 'error',
          reason: 'error',
          error: endedWith(undefined, call.model, 'fleet: the gateway failed'),
          failure: {code: 'internal', retry: false, attempts: attempt},
        };
        return;
      }
      if (failed === undefined || call.signal.aborted) return;
      const {transient, ...failure} = classify(
        {...failed, contextWindow: call.model.contextWindow},
        this.platform.now(),
      );
      const said = `${failure.code}${failure.status === undefined ? '' : ` (${String(failure.status)})`}: ${failed.message.errorMessage ?? 'no message'}`;
      const wait =
        transient && !failed.forwarded
          ? waitOf(this.retry, attempt, failure.retryAfterMs)
          : undefined;
      if (wait !== undefined) {
        this.platform.log(
          `a call of ${name} for ${call.by.id} failed, ${said}; trying it again in ${String(wait)} ms, attempt ${String(attempt + 1)} of ${String(this.retry.retries + 1)}`,
        );
        if (!(await this.sleep(wait, call.signal))) return;
        continue;
      }
      this.platform.log(
        `a call of ${name} for ${call.by.id} failed, ${said}, after ${String(attempt)} attempt${attempt === 1 ? '' : 's'}`,
      );
      yield {
        type: 'error',
        reason: 'error',
        error: {...failed.message, stopReason: 'error'},
        failure: {
          ...failure,
          retry: transient && failed.forwarded,
          attempts: attempt,
        },
      };
      return;
    }
  }

  /**
   * An attempt at the provider, once a lane is free, which it holds until it
   * ends: its events, sent on as they come, but its `start`, held until the
   * first of its response, so that none of an attempt that fails before it
   * reaches the caller; one that falls silent for the stall time is given up.
   * @returns how it failed, if it did; nothing once it ended well, or its
   *     caller is gone.
   */
  private async *attempt(
    call: Call,
    attempt: number,
  ): AsyncGenerator<CallEvent, Failed | undefined> {
    const give = await this.lanes.take(call.signal);
    const given = new AbortController();
    const giveUp = (): void => {
      given.abort(call.signal.reason);
    };
    call.signal.addEventListener('abort', giveUp, {once: true});
    let response: ProviderResponse | undefined;
    let forwarded = false;
    let last: AssistantMessage | undefined;
    try {
      const stream = call.models.streamSimple(call.model, call.context, {
        ...call.options,
        maxRetries: 0,
        signal: given.signal,
        onResponse: answered => {
          response = answered;
        },
      });
      this.logUsage(call, attempt, stream.result());
      const events = stream[Symbol.asyncIterator]();
      const held: CallEvent[] = [];
      for (;;) {
        const next = await this.within(events.next());
        if (next === STALLED) {
          given.abort(new Error('the response fell silent'));
          // What it says once given up is not waited for.
          void events.return?.(undefined)?.catch(() => {});
          return {
            message: endedWith(
              last,
              call.model,
              `${call.provider}/${call.model.id} said nothing for ${String(this.stallMs)} ms, and was given up`,
            ),
            ...(response === undefined ? {} : {response}),
            stalled: true,
            forwarded,
          };
        }
        if (next.done === true) {
          return {
            message: endedWith(
              last,
              call.model,
              "the provider's response ended without its end",
            ),
            ...(response === undefined ? {} : {response}),
            stalled: false,
            forwarded,
          };
        }
        const event = next.value;
        if (event.type === 'error') {
          if (call.signal.aborted) return undefined;
          return {
            message: event.error,
            ...(response === undefined ? {} : {response}),
            stalled: false,
            forwarded,
          };
        }
        if (event.type !== 'done') last = event.partial;
        if (!forwarded && event.type === 'start') {
          held.push(event);
          continue;
        }
        if (!forwarded) {
          forwarded = true;
          yield* held;
        }
        yield event;
        if (event.type === 'done') return undefined;
      }
    } finally {
      call.signal.removeEventListener('abort', giveUp);
      give();
    }
  }

  /** What `next` gives, or {@link STALLED}, once the stall time passes. */
  private async within<T>(next: Promise<T>): Promise<T | typeof STALLED> {
    let cancel = (): void => {};
    const stalled = new Promise<typeof STALLED>(resolve => {
      cancel = this.platform.after(this.stallMs, () => {
        resolve(STALLED);
      });
    });
    try {
      return await Promise.race([next, stalled]);
    } finally {
      cancel();
    }
  }

  /**
   * Wait `ms`, unless `signal` gives up first.
   * @returns whether the wait ended.
   */
  private sleep(ms: number, signal: AbortSignal): Promise<boolean> {
    if (signal.aborted) return Promise.resolve(false);
    return new Promise(resolve => {
      const cancel = this.platform.after(ms, () => {
        signal.removeEventListener('abort', givenUp);
        resolve(true);
      });
      const givenUp = (): void => {
        cancel();
        resolve(false);
      };
      signal.addEventListener('abort', givenUp, {once: true});
    });
  }

  /** Log an attempt's usage, as pi-ai reports it, once its response ends. */
  private logUsage(
    call: Call,
    attempt: number,
    ended: Promise<AssistantMessage>,
  ): void {
    void ended.then(
      async message => {
        await this.usage
          .append({
            at: this.platform.now().toISOString(),
            user: call.by.id,
            ...(call.by.box === undefined ? {} : {box: call.by.box}),
            ...(call.run === undefined ? {} : {run: call.run}),
            provider: call.provider,
            model: call.model.id,
            attempt,
            ended: message.stopReason,
            usage: message.usage,
          })
          .catch((error: unknown) => {
            this.platform.log(`cannot log a call's usage: ${messageOf(error)}`);
          });
      },
      () => {},
    );
  }

  /**
   * Whose credential `by`'s calls of `provider` use: its own, if it has one,
   * else the public one, one set with `public` or the gateway's
   * environment's, if there is one.
   */
  private async sourceOf(
    provider: string,
    by: User,
  ): Promise<CredentialSource> {
    if ((await this.scope(by.id).credentials.read(provider)) !== undefined) {
      return 'own';
    }
    try {
      return (await this.scope().models.checkAuth(provider)) === undefined
        ? 'none'
        : 'public';
    } catch (error) {
      this.platform.log(
        `cannot check the public credential of ${provider}: ${messageOf(error)}`,
      );
      return 'none';
    }
  }

  /**
   * Refuse a call for `run` unless it names a run as the service `tau` does,
   * `<service>/<id>`, of a service `by` serves.
   */
  private checkRun(run: string, by: User): void {
    const slash = run.indexOf('/');
    const service = run.slice(0, slash);
    if (slash < 0 || !SERVICE_NAME.test(service) || slash === run.length - 1) {
      throw new ConnectError(
        `fleet: a call's run is <service>/<id>, as the service tau names it, not ${run}`,
        Code.InvalidArgument,
      );
    }
    if (!this.serves(service, by.id)) {
      throw new ConnectError(
        `fleet: the run ${run} is of ${service}, which ${by.id} does not serve`,
        Code.PermissionDenied,
      );
    }
  }

  /** The public scope, or user `user`'s, made as first needed. */
  private scope(user?: string): Scope {
    if (user === undefined) {
      this.publicScope ??= this.scopeOf(
        join(this.dir, 'credentials', 'public.json'),
        this.ambient,
      );
      return this.publicScope;
    }
    let scope = this.users.get(user);
    if (scope === undefined) {
      scope = this.scopeOf(
        join(this.dir, 'credentials', 'users', `${user}.json`),
        NO_AMBIENT,
      );
      this.users.set(user, scope);
    }
    return scope;
  }

  /**
   * pi-ai's providers, their models as the config overrides them, and the
   * custom ones, on a file's credentials.
   */
  private scopeOf(file: string, authContext: AuthContext): Scope {
    const credentials = new FileCredentials(file);
    const models = createModels({credentials, authContext});
    const configs = this.options.providers ?? {};
    for (const provider of builtinProviders()) {
      const config = configs[provider.id];
      models.setProvider(
        config === undefined || isCustom(config)
          ? provider
          : overridden(provider, config),
      );
    }
    for (const [name, config] of Object.entries(configs)) {
      if (isCustom(config)) models.setProvider(customProvider(name, config));
    }
    return {credentials, models};
  }

  /**
   * The id of this installation, as a login that needs one says it, made as
   * first needed and kept in the gateway's home.
   */
  private deviceId(): Promise<string> {
    this.device ??= (async () => {
      const file = join(this.dir, 'device-id');
      try {
        return (await readFile(file, 'utf8')).trim();
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
      const id = randomUUID();
      await mkdir(dirname(file), {recursive: true, mode: 0o700});
      await writeFile(file, `${id}\n`, {mode: 0o600});
      return id;
    })().catch((error: unknown) => {
      this.device = undefined;
      throw error;
    });
    return this.device;
  }
}

/** A response that fell silent, as {@link GatewayModels.within} says. */
const STALLED = Symbol('stalled');

/** A call, as its attempts make it. */
interface Call {
  /** Who calls: a client, or a box, for its owner. */
  readonly by: Principal;
  readonly run?: string;
  readonly provider: string;
  /** The scope's collection it is made with. */
  readonly models: MutableModels;
  readonly model: Model<Api>;
  readonly context: Context;
  readonly options: MessagesRequest['options'];
  readonly signal: AbortSignal;
}

/** An attempt that failed, as the gateway saw it. */
interface Failed {
  /** How its response ended, as pi-ai has it. */
  readonly message: AssistantMessage;
  /** The provider's answer, its status and headers, if it answered. */
  readonly response?: ProviderResponse;
  /** Whether it fell silent, and was given up. */
  readonly stalled: boolean;
  /** Whether any of its response reached the caller. */
  readonly forwarded: boolean;
}

/**
 * The message a response ended with, failed, as `errorMessage` says: what it
 * said last, or nothing, of `model`.
 */
function endedWith(
  last: AssistantMessage | undefined,
  model: Model<Api>,
  errorMessage: string,
): AssistantMessage {
  return {
    ...(last ?? {
      role: 'assistant',
      content: [],
      api: model.api,
      provider: model.provider,
      model: model.id,
      usage: {
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 0,
        cost: {input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0},
      },
      timestamp: Date.now(),
    }),
    stopReason: 'error',
    errorMessage,
  };
}

/** A refusal: no provider is `name`. */
function noProvider(name: string): ConnectError {
  return new ConnectError(`fleet: no provider ${name}`, Code.NotFound);
}
