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
  type ProviderAuth,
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
import {compareText} from '../util/order.ts';
import {FileCredentials} from './credentials.ts';
import {classify, type Classified} from './failure.ts';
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
    const providers = [...this.scope().models.getProviders()];
    providers.sort((a, b) => compareText(a.id, b.id));
    return await Promise.all(
      providers.map(async ({id, name, auth}) => ({
        name: id,
        title: name,
        auth: authOptions(auth),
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
      providers.map(provider => this.modelsOf(provider, by)),
    );
    return lists.flat();
  }

  /**
   * The models of a provider `by` can use now, by id: none without a
   * credential for it, or when they cannot be listed, which is logged.
   */
  private async modelsOf(
    {name, credential}: ProviderInfo,
    by: User,
  ): Promise<ModelInfo[]> {
    if (credential === 'none') return [];
    try {
      const {models} = this.scope(credential === 'own' ? by.id : undefined);
      const available = await models.getAvailable(name);
      const listed = available.map(model => ({
        id: `${name}/${model.id}`,
        model,
      }));
      return listed.sort((a, b) => compareText(a.id, b.id));
    } catch (error) {
      this.platform.log(
        `cannot list the models of ${name} for ${by.id}: ${messageOf(error)}`,
      );
      return [];
    }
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
      const kind = method === 'oauth' ? 'OAuth' : 'API key';
      throw new ConnectError(
        `fleet: ${provider} takes no ${kind} login`,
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
    const called = await this.modelFor(by, id);
    return this.attempts({by, run, ...called, context, options, signal});
  }

  /**
   * The model `id` names, its provider, and the collection it is called with,
   * the scope's whose credential `by`'s calls of it use; refused without one.
   */
  private async modelFor(
    by: User,
    id: string,
  ): Promise<Pick<Call, 'provider' | 'models' | 'model'>> {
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
    return {provider, models, model};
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
    const what = `a call of ${nameOf(call)} for ${call.by.id}`;
    for (let attempt = 1; ; attempt++) {
      let failed: Failed | undefined;
      try {
        failed = yield* this.attempt(call, attempt);
      } catch (error) {
        if (call.signal.aborted) return;
        this.platform.log(`${what} failed: ${traceOf(error)}`);
        yield gatewayFailure(call, attempt);
        return;
      }
      if (failed === undefined || call.signal.aborted) return;
      const why = classify(
        {...failed, contextWindow: call.model.contextWindow},
        this.platform.now(),
      );
      const said = `${codeOf(why)}: ${failed.message.errorMessage ?? 'no message'}`;
      const wait = this.waitAfter(attempt, failed, why);
      if (wait === undefined) {
        const attempts = attempt === 1 ? '1 attempt' : `${attempt} attempts`;
        this.platform.log(`${what} failed, ${said}, after ${attempts}`);
        yield failureOf(failed, why, attempt);
        return;
      }
      this.platform.log(
        `${what} failed, ${said}; trying it again in ${wait} ms, attempt ${attempt + 1} of ${this.retry.retries + 1}`,
      );
      const waited = await this.sleep(wait, call.signal);
      if (!waited) return;
    }
  }

  /**
   * How long to wait before a call is tried again after attempt `attempt`;
   * none, when it is not: some of its response reached the caller, trying
   * again mends nothing, or the retry policy says no.
   */
  private waitAfter(
    attempt: number,
    {forwarded}: Failed,
    {transient, retryAfterMs}: Classified,
  ): number | undefined {
    if (!transient || forwarded) return undefined;
    return waitOf(this.retry, attempt, retryAfterMs);
  }

  /**
   * An attempt at the provider, once a lane is free, which it holds until it
   * ends, however it ends: its events, as {@link respond} sends them on.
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
    try {
      return yield* this.respond(call, attempt, given);
    } finally {
      call.signal.removeEventListener('abort', giveUp);
      give();
    }
  }

  /**
   * An attempt's response: its events, sent on as they come, but its `start`,
   * held until the first of its response, so that none of an attempt that
   * fails before it reaches the caller; one that falls silent for the stall
   * time is given up, by `given`, as the attempt is.
   * @returns how it failed, as {@link attempt} does.
   */
  private async *respond(
    call: Call,
    attempt: number,
    given: AbortController,
  ): AsyncGenerator<CallEvent, Failed | undefined> {
    const progress = new Progress(call.model);
    const stream = call.models.streamSimple(call.model, call.context, {
      ...call.options,
      maxRetries: 0,
      signal: given.signal,
      onResponse: answered => {
        progress.response = answered;
      },
    });
    this.logUsage(call, attempt, stream.result());
    const events = stream[Symbol.asyncIterator]();
    for (;;) {
      const next = await this.within(events.next());
      if (next === STALLED) {
        given.abort(new Error('the response fell silent'));
        // What it says once given up is not waited for.
        void events.return?.(undefined)?.catch(() => {});
        return progress.stalled(
          `${nameOf(call)} said nothing for ${this.stallMs} ms, and was given up`,
        );
      }
      if (next.done === true) {
        return progress.brokenOff(
          "the provider's response ended without its end",
        );
      }
      const event = next.value;
      if (event.type === 'error') {
        return call.signal.aborted ? undefined : progress.failed(event.error);
      }
      yield* progress.sentOn(event);
      if (event.type === 'done') return undefined;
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
            box: call.by.box,
            run: call.run,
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
    const own = await this.scope(by.id).credentials.read(provider);
    if (own !== undefined) return 'own';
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
    this.device ??= keptId(join(this.dir, 'device-id')).catch(
      (error: unknown) => {
        this.device = undefined;
        throw error;
      },
    );
    return this.device;
  }
}

/** The ways a provider's credential is had, an API key first. */
function authOptions({apiKey, oauth}: ProviderAuth): AuthOption[] {
  const options: AuthOption[] = [];
  if (apiKey !== undefined) {
    const login = apiKey.login !== undefined;
    options.push({method: 'api_key', name: apiKey.name, login});
  }
  if (oauth !== undefined) {
    const {name, loginLabel} = oauth;
    options.push({method: 'oauth', name, loginLabel, login: true});
  }
  return options;
}

/** The id the file `file` keeps, made, and the file with it, if none is. */
async function keptId(file: string): Promise<string> {
  try {
    const kept = await readFile(file, 'utf8');
    return kept.trim();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  const id = randomUUID();
  await mkdir(dirname(file), {recursive: true, mode: 0o700});
  await writeFile(file, `${id}\n`, {mode: 0o600});
  return id;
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

/** How far an attempt's response has come. */
class Progress {
  /** The provider's answer, once it answered. */
  response: ProviderResponse | undefined;
  /** What the response said last, as pi-ai has it. */
  private last: AssistantMessage | undefined;
  /** A `start` that came, until it is sent on. */
  private readonly held: CallEvent[] = [];
  /** Whether any of the response was sent on. */
  private forwarded = false;

  constructor(private readonly model: Model<Api>) {}

  /**
   * What is sent on as `event` comes: nothing yet for a `start`; what was held
   * first, with the first of the response.
   */
  sentOn(
    event: Exclude<AssistantMessageEvent, {type: 'error'}>,
  ): readonly CallEvent[] {
    if (event.type !== 'done') this.last = event.partial;
    if (this.forwarded) return [event];
    this.held.push(event);
    if (event.type === 'start') return [];
    this.forwarded = true;
    return this.held;
  }

  /** The attempt failed, its response ended as `message` says. */
  failed(message: AssistantMessage): Failed {
    return this.failure(message, false);
  }

  /** The attempt failed, its response broken off, as `errorMessage` says. */
  brokenOff(errorMessage: string): Failed {
    return this.failure(endedWith(this.last, this.model, errorMessage), false);
  }

  /** The attempt was given up, silent, as `errorMessage` says. */
  stalled(errorMessage: string): Failed {
    return this.failure(endedWith(this.last, this.model, errorMessage), true);
  }

  private failure(message: AssistantMessage, stalled: boolean): Failed {
    const {response, forwarded} = this;
    return {message, response, stalled, forwarded};
  }
}

/** The model a call is of, as it names it. */
function nameOf({provider, model}: Call): string {
  return `${provider}/${model.id}`;
}

/** The end of a call the gateway itself failed, at attempt `attempts`. */
function gatewayFailure({model}: Call, attempts: number): CallEvent {
  return {
    type: 'error',
    reason: 'error',
    error: endedWith(undefined, model, 'fleet: the gateway failed'),
    failure: {code: 'internal', retry: false, attempts},
  };
}

/**
 * The end of a call whose last attempt, the `attempts`th, failed: its caller
 * may try again what may pass, if the gateway did not, for some of the
 * response had reached the caller.
 */
function failureOf(
  {message, forwarded}: Failed,
  {transient, ...why}: Classified,
  attempts: number,
): CallEvent {
  return {
    type: 'error',
    reason: 'error',
    error: {...message, stopReason: 'error'},
    failure: {...why, retry: transient && forwarded, attempts},
  };
}

/** A failure's code, and the status it came with, if any, for the log. */
function codeOf({code, status}: Classified): string {
  return status === undefined ? code : `${code} (${status})`;
}

/** What a thrown value says for the log, with where it was thrown. */
function traceOf(error: unknown): string {
  return error instanceof Error
    ? (error.stack ?? error.message)
    : String(error);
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
