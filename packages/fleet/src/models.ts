/**
 * The gateway's models, as a client uses them (docs/fleet-gateway/models.md):
 * `fleet.gateway.v1.Models`, the models the caller can use, the providers,
 * a login relayed to an interaction shaped as pi-ai's, so that a pi-ai
 * caller passes its own, and a logout; and the endpoint a pi-ai pi-messages
 * client calls a model at, the gateway's address, the client's token, and a
 * fetch that reaches the gateway wherever it is (./fetch.ts). No part of
 * pi-ai is in it.
 * @module @sleepymug/fleet/models
 */

import {create} from '@bufbuild/protobuf';
import type {Client} from '@connectrpc/connect';
import {
  type AuthEvent as AuthEventMessage,
  AuthMethod,
  CredentialSource,
  type LoginRequest,
  LoginRequestSchema,
  type Models,
  PromptKind,
} from '@sleepymug/fleet-protocol/gateway';

/** How one logs in to a provider: with an API key, or by OAuth. */
export type AuthType = 'api_key' | 'oauth';

/**
 * A question a login asks, as pi-ai's `AuthPrompt` has it; `signal` aborts
 * once the login no longer waits on it.
 */
export type AuthPrompt = {signal?: AbortSignal} & (
  | {type: 'text'; message: string; placeholder?: string}
  | {type: 'secret'; message: string; placeholder?: string}
  | {
      type: 'select';
      message: string;
      options: ReadonlyArray<{id: string; label: string; description?: string}>;
    }
  | {type: 'manual_code'; message: string; placeholder?: string}
);

/** Something a login tells the user, as pi-ai's `AuthEvent` has it. */
export type AuthEvent =
  | {
      type: 'info';
      message: string;
      links?: ReadonlyArray<{url: string; label?: string}>;
    }
  | {type: 'auth_url'; url: string; instructions?: string}
  | {
      type: 'device_code';
      userCode: string;
      verificationUri: string;
      openBrowserOnConfirm?: boolean;
      copyCodeOnConfirm?: boolean;
      intervalSeconds?: number;
      expiresInSeconds?: number;
    }
  | {type: 'progress'; message: string};

/**
 * What a login asks and tells its user through, as pi-ai's `AuthInteraction`
 * has it: `prompt` answers a question, `notify` is told what to show, and
 * `signal` cancels the login.
 */
export interface AuthInteraction {
  signal?: AbortSignal;
  prompt(prompt: AuthPrompt): Promise<string>;
  notify(event: AuthEvent): void;
}

/** A model the caller can use now. */
export interface ModelInfo {
  /** Its id as a call names it, `<provider>/<id>`. */
  readonly id: string;
  /**
   * pi-ai's description of it, its `Model`: its name, its API, its context
   * window, and the rest.
   */
  readonly description: Readonly<Record<string, unknown>>;
}

/** A provider the gateway offers. */
export interface ProviderInfo {
  /** Its id, which its models' ids begin with. */
  readonly name: string;
  /** What pi-ai calls it, for a person. */
  readonly title: string;
  /** The ways its credentials are had, as pi-ai has them. */
  readonly auth: ReadonlyArray<{
    readonly method: AuthType;
    /** pi-ai's name for it. */
    readonly name: string;
    /** What a choice of it is labelled, if pi-ai labels it. */
    readonly loginLabel?: string;
    /** Whether one logs in by it. */
    readonly login: boolean;
  }>;
  /** Whose credential the caller's calls of it use. */
  readonly credential: 'own' | 'public' | 'none';
}

/** A credential stored, without its secrets. */
export interface StoredCredential {
  readonly provider: string;
  readonly method: AuthType;
  /** Whether it is the public one; else the caller's own. */
  readonly public: boolean;
}

/**
 * Where a pi-ai pi-messages client calls the gateway's models: `baseUrl`, its
 * models' `baseUrl`, the gateway's origin and `/models`; `apiKey`, the
 * client's token, or, for one without, as in a box, `none`, which pi-ai needs
 * said; and `fetch`, which reaches the gateway at its address.
 */
export interface ModelsEndpoint {
  readonly baseUrl: string;
  readonly apiKey: string;
  readonly fetch: typeof globalThis.fetch;
}

const METHODS: Readonly<Record<AuthType, AuthMethod>> = {
  api_key: AuthMethod.API_KEY,
  oauth: AuthMethod.OAUTH,
};

const SOURCES: Readonly<Record<CredentialSource, ProviderInfo['credential']>> =
  {
    [CredentialSource.UNSPECIFIED]: 'none',
    [CredentialSource.NONE]: 'none',
    [CredentialSource.OWN]: 'own',
    [CredentialSource.PUBLIC]: 'public',
  };

/** The gateway's models, as `fleet.models` has them. */
export class FleetModels {
  /** @internal */
  constructor(
    /** The gateway's API, `Models`, as a Connect client. */
    readonly api: Client<typeof Models>,
    /** Where a pi-ai pi-messages client calls the models. */
    readonly endpoint: ModelsEndpoint,
  ) {}

  /**
   * The models the caller can use now, by provider, then by id; `signal`
   * gives the call up.
   */
  async list({signal}: {signal?: AbortSignal} = {}): Promise<ModelInfo[]> {
    return (
      await this.api.list({}, signal === undefined ? {} : {signal})
    ).models.map(({id, description}) => ({
      id,
      description: JSON.parse(description) as Record<string, unknown>,
    }));
  }

  /** Every provider the gateway offers, by name. */
  async providers(): Promise<ProviderInfo[]> {
    return (await this.api.providers({})).providers.map(provider => ({
      name: provider.name,
      title: provider.title,
      auth: provider.auth.map(option => ({
        method: option.method === AuthMethod.OAUTH ? 'oauth' : 'api_key',
        name: option.name,
        ...(option.loginLabel === '' ? {} : {loginLabel: option.loginLabel}),
        login: option.login,
      })),
      credential: SOURCES[provider.credential],
    }));
  }

  /**
   * Log in to `provider` with pi-ai's login of it, run by the gateway, by
   * `method`, `interaction` told what it tells and asked what it asks, and
   * keep the credential it gives: the caller's own, or, `public`, the one
   * every user's calls use that has none of its own, a holder's of
   * `fleet:credentials.public` to set.
   * @throws the gateway's ConnectError when the login fails, or the error
   *     `interaction` failed a prompt with.
   */
  async login(
    provider: string,
    method: AuthType,
    interaction: AuthInteraction,
    {public: isPublic = false}: {public?: boolean} = {},
  ): Promise<StoredCredential> {
    const call = new AbortController();
    const signal =
      interaction.signal === undefined
        ? call.signal
        : AbortSignal.any([interaction.signal, call.signal]);
    const requests = new Requests();
    requests.push({
      step: {
        case: 'start',
        value: {provider, method: METHODS[method], public: isPublic},
      },
    });
    /** Each prompt waited on, by its id: what withdraws it. */
    const waiting = new Map<number, AbortController>();
    /** Why the client gave the login up, if it did. */
    let failed: {error: unknown} | undefined;
    try {
      for await (const {step} of this.api.login(requests, {signal})) {
        switch (step.case) {
          case 'event': {
            const event = eventOf(step.value);
            if (event !== undefined) interaction.notify(event);
            break;
          }
          case 'prompt': {
            const {id, kind, message, placeholder, options} = step.value;
            const withdraw = new AbortController();
            waiting.set(id, withdraw);
            const said = placeholder === '' ? {} : {placeholder};
            const prompt: AuthPrompt =
              kind === PromptKind.SELECT
                ? {
                    type: 'select',
                    message,
                    options: options.map(option => ({
                      id: option.id,
                      label: option.label,
                      ...(option.description === ''
                        ? {}
                        : {description: option.description}),
                    })),
                    signal: withdraw.signal,
                  }
                : {
                    type:
                      kind === PromptKind.SECRET
                        ? 'secret'
                        : kind === PromptKind.MANUAL_CODE
                          ? 'manual_code'
                          : 'text',
                    message,
                    ...said,
                    signal: withdraw.signal,
                  };
            interaction.prompt(prompt).then(
              value => {
                if (!waiting.delete(id)) return;
                requests.push({
                  step: {case: 'answer', value: {prompt: id, value}},
                });
              },
              (error: unknown) => {
                if (!waiting.delete(id)) return;
                failed = {error};
                call.abort(error);
              },
            );
            break;
          }
          case 'withdrawn':
            waiting
              .get(step.value)
              ?.abort(new Error('the login no longer waits on it'));
            waiting.delete(step.value);
            break;
          case 'done':
            return {
              provider: step.value.provider,
              method:
                step.value.method === AuthMethod.OAUTH ? 'oauth' : 'api_key',
              public: step.value.public,
            };
          case undefined:
            break;
          default:
            throw new TypeError(
              `no login step ${JSON.stringify(step satisfies never)}`,
            );
        }
      }
      throw new Error('fleet: the gateway ended the login without its end');
    } catch (error) {
      throw failed === undefined ? error : failed.error;
    } finally {
      for (const withdraw of waiting.values()) {
        withdraw.abort(new Error('the login ended'));
      }
      requests.end();
    }
  }

  /**
   * Drop the caller's own credential for `provider`, or, `public`, the public
   * one, a holder's of `fleet:credentials.public` to drop.
   */
  async logout(
    provider: string,
    {public: isPublic = false}: {public?: boolean} = {},
  ): Promise<void> {
    await this.api.logout({provider, public: isPublic});
  }
}

/** A login's event, as pi-ai has it; none for one that says nothing. */
function eventOf({event}: AuthEventMessage): AuthEvent | undefined {
  switch (event.case) {
    case 'info':
      return {
        type: 'info',
        message: event.value.message,
        links: event.value.links.map(({url, label}) => ({
          url,
          ...(label === '' ? {} : {label}),
        })),
      };
    case 'authUrl':
      return {
        type: 'auth_url',
        url: event.value.url,
        ...(event.value.instructions === ''
          ? {}
          : {instructions: event.value.instructions}),
      };
    case 'deviceCode': {
      const code = event.value;
      return {
        type: 'device_code',
        userCode: code.userCode,
        verificationUri: code.verificationUri,
        ...(code.openBrowserOnConfirm === undefined
          ? {}
          : {openBrowserOnConfirm: code.openBrowserOnConfirm}),
        ...(code.copyCodeOnConfirm === undefined
          ? {}
          : {copyCodeOnConfirm: code.copyCodeOnConfirm}),
        ...(code.intervalSeconds === 0
          ? {}
          : {intervalSeconds: code.intervalSeconds}),
        ...(code.expiresInSeconds === 0
          ? {}
          : {expiresInSeconds: code.expiresInSeconds}),
      };
    }
    case 'progress':
      return {type: 'progress', message: event.value};
    case undefined:
      return undefined;
    default:
      throw new TypeError(
        `no login event ${JSON.stringify(event satisfies never)}`,
      );
  }
}

/** A login's requests, sent as they are pushed, until they end. */
class Requests implements AsyncIterable<LoginRequest> {
  private readonly queue: LoginRequest[] = [];
  private wake: (() => void) | undefined;
  private ended = false;

  push(request: Parameters<typeof create<typeof LoginRequestSchema>>[1]): void {
    this.queue.push(create(LoginRequestSchema, request));
    this.notify();
  }

  end(): void {
    this.ended = true;
    this.notify();
  }

  async *[Symbol.asyncIterator](): AsyncGenerator<LoginRequest> {
    for (;;) {
      const request = this.queue.shift();
      if (request !== undefined) {
        yield request;
        continue;
      }
      if (this.ended) return;
      await new Promise<void>(resolve => {
        this.wake = resolve;
      });
    }
  }

  private notify(): void {
    const wake = this.wake;
    this.wake = undefined;
    wake?.();
  }
}
