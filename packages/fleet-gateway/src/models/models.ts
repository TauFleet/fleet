/**
 * The gateway's models (docs/fleet-gateway/models.md): pi-ai, run in the
 * gateway, with pi-ai's own providers and the custom ones its config names
 * (./providers.ts), and the credentials it keeps (./credentials.ts), each
 * user's own and the public ones, which an admin sets, or which the gateway's
 * own environment gives, as pi-ai's ambient auth. Each scope, the public one
 * and each user's, is a pi-ai `Models` collection of its own, on its own
 * credentials: the public one sees the gateway's environment, a user's none.
 * A call made by a user uses its own credential for the model's provider,
 * else the public one: it goes to the collection of the scope whose
 * credential it uses, holding a lane (./lanes.ts) while it runs, and its
 * usage is logged (./usage.ts).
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
  type AssistantMessageEvent,
  type AuthContext,
  type AuthInteraction,
  type AuthType,
  type Context,
  type Model,
  type MutableModels,
  type SimpleStreamOptions,
} from '@earendil-works/pi-ai';
import {builtinProviders} from '@earendil-works/pi-ai/providers/all';
import {SERVICE_NAME} from '@sleepymug/fleet-protocol/wire';
import type {User} from '../auth/principal.ts';
import type {Platform} from '../platform.ts';
import {messageOf} from '../util/error.ts';
import {FileCredentials} from './credentials.ts';
import {Lanes} from './lanes.ts';
import {
  customProvider,
  isCustom,
  overridden,
  type ProviderConfig,
} from './providers.ts';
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
   * The gateway's own environment, whose credentials, pi-ai's ambient auth,
   * are public: by default its process's.
   */
  readonly ambient?: AuthContext;
}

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
  private readonly lanes: Lanes;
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
   * the public one, which only an admin is let set.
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
   * an admin is let drop.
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
   * public one, once a lane is free, for `run`, if it names one, which must
   * be of a service `by` serves; `signal` gives it up. It is one attempt at
   * the provider: a caller that would try again asks again, so that each
   * attempt takes its lane and has its usage.
   * @returns the response's events, as pi-ai streams them, the last `done`
   *     or `error`.
   */
  async call(
    by: User,
    {model: id, context, options}: MessagesRequest,
    {run, signal}: {run?: string; signal: AbortSignal},
  ): Promise<AsyncIterable<AssistantMessageEvent>> {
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
    const give = await this.lanes.take(signal);
    let stream;
    try {
      stream = models.streamSimple(model, context, {
        ...options,
        maxRetries: 0,
        signal,
      });
    } catch (error) {
      give();
      throw error;
    }
    void stream.result().then(
      async message => {
        give();
        await this.usage
          .append({
            at: this.platform.now().toISOString(),
            user: by.id,
            ...(run === undefined ? {} : {run}),
            provider,
            model: model.id,
            ended: message.stopReason,
            usage: message.usage,
          })
          .catch((error: unknown) => {
            this.platform.log(`cannot log a call's usage: ${messageOf(error)}`);
          });
      },
      () => {
        give();
      },
    );
    return (async function* () {
      try {
        yield* stream;
      } finally {
        give();
      }
    })();
  }

  /**
   * Whose credential `by`'s calls of `provider` use: its own, if it has one,
   * else the public one, an admin's or the gateway's environment's, if there
   * is one.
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
   * Refuse a call for `run` unless it names a run as the service `arun` does,
   * `<service>/<id>`, of a service `by` serves.
   */
  private checkRun(run: string, by: User): void {
    const slash = run.indexOf('/');
    const service = run.slice(0, slash);
    if (slash < 0 || !SERVICE_NAME.test(service) || slash === run.length - 1) {
      throw new ConnectError(
        `fleet: a call's run is <service>/<id>, as the service arun names it, not ${run}`,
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

/** A refusal: no provider is `name`. */
function noProvider(name: string): ConnectError {
  return new ConnectError(`fleet: no provider ${name}`, Code.NotFound);
}
