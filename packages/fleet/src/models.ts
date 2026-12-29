/**
 * The gateway's models, as a client uses them (docs/fleet-gateway/models.md):
 * `fleet.gateway.v1.Models`, the models the caller can use, the providers,
 * a login relayed to an interaction shaped as pi-ai's, so that a pi-ai
 * caller passes its own, a logout, and what was used; and the endpoint a pi-ai
 * pi-messages client calls a model at, the gateway's address, the client's
 * token, and a fetch that reaches the gateway wherever it is (./fetch.ts). No
 * part of pi-ai is in it.
 * @module @sleepymug/fleet/models
 */

import {timestampFromDate} from '@bufbuild/protobuf/wkt';
import type {Client} from '@connectrpc/connect';
import {
  type AuthEvent as AuthEventMessage,
  type AuthLink,
  AuthMethod,
  type AuthOption,
  type AuthPrompt as AuthPromptMessage,
  CredentialSource,
  type DayUsage as DayUsageMessage,
  type DeviceCode,
  type LoginResponse,
  type Models,
  PromptKind,
  type PromptOption,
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
 * What a user used of a model in a day, UTC: its attempts at the model's
 * provider, those of them that failed, its tokens, and their cost at pi-ai's
 * list prices, in US dollars.
 */
export interface DayUsage {
  /** As `2026-12-28`. */
  readonly day: string;
  readonly user: string;
  /** `<provider>/<id>`. */
  readonly model: string;
  readonly attempts: number;
  readonly failed: number;
  readonly input: number;
  readonly output: number;
  readonly cacheRead: number;
  readonly cacheWrite: number;
  readonly cost: number;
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
    const {models} = await this.api.list(
      {},
      signal === undefined ? {} : {signal},
    );
    return models.map(({id, description}) => ({
      id,
      description: JSON.parse(description) as Record<string, unknown>,
    }));
  }

  /** Every provider the gateway offers, by name. */
  async providers(): Promise<ProviderInfo[]> {
    const {providers} = await this.api.providers({});
    return providers.map(provider => ({
      name: provider.name,
      title: provider.title,
      auth: provider.auth.map(authOf),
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
    const relay = new LoginRelay(interaction, async (login, prompt, value) => {
      await this.api.answer({login, prompt, value});
    });
    try {
      const request = {provider, method: METHODS[method], public: isPublic};
      const responses = this.api.login(request, {signal: relay.signal});
      for await (const {step} of responses) {
        const stored = relay.take(step);
        if (stored !== undefined) return stored;
      }
      throw new Error('fleet: the gateway ended the login without its end');
    } catch (error) {
      throw relay.failed === undefined ? error : relay.failed.error;
    } finally {
      relay.end();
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

  /**
   * What was used from `since` on, or ever, by day, the latest first, by the
   * caller's own user, or, `all`, by every user, a holder's of
   * `fleet:users.admin` to ask.
   */
  async usage({
    since,
    all = false,
  }: {since?: Date; all?: boolean} = {}): Promise<DayUsage[]> {
    const {days} = await this.api.usage({
      since: since === undefined ? undefined : timestampFromDate(since),
      all,
    });
    return days.map(usageOf);
  }
}

function usageOf(used: DayUsageMessage): DayUsage {
  return {
    day: used.day,
    user: used.user,
    model: used.model,
    attempts: used.attempts,
    failed: used.failed,
    input: Number(used.inputTokens),
    output: Number(used.outputTokens),
    cacheRead: Number(used.cacheReadTokens),
    cacheWrite: Number(used.cacheWriteTokens),
    cost: used.cost,
  };
}

/** Sends the gateway the answer to a login's prompt, both by their ids. */
type SendAnswer = (
  login: string,
  prompt: number,
  value: string,
) => Promise<void>;

/** A login going on: its steps put to `interaction`, its answers sent back. */
class LoginRelay {
  /** Aborted once the user, or a prompt that failed, gives the login up. */
  readonly signal: AbortSignal;
  /** Why the client gave the login up, if it did. */
  failed: {error: unknown} | undefined;
  private readonly call = new AbortController();
  /** Each prompt waited on, by its id: what withdraws it. */
  private readonly waiting = new Map<number, AbortController>();

  /** The login's id, which the gateway says first. */
  private login = '';

  constructor(
    private readonly interaction: AuthInteraction,
    private readonly send: SendAnswer,
  ) {
    this.signal =
      interaction.signal === undefined
        ? this.call.signal
        : AbortSignal.any([interaction.signal, this.call.signal]);
  }

  /** Take the login's next step; the last gives the credential stored. */
  take(step: LoginResponse['step']): StoredCredential | undefined {
    switch (step.case) {
      case 'login':
        this.login = step.value;
        return undefined;
      case 'event': {
        const event = eventOf(step.value);
        if (event !== undefined) this.interaction.notify(event);
        return undefined;
      }
      case 'prompt':
        this.ask(step.value);
        return undefined;
      case 'withdrawn':
        this.withdraw(step.value);
        return undefined;
      case 'done':
        return {
          provider: step.value.provider,
          method: authTypeOf(step.value.method),
          public: step.value.public,
        };
      case undefined:
        return undefined;
      default:
        throw new TypeError(
          `no login step ${JSON.stringify(step satisfies never)}`,
        );
    }
  }

  /** Withdraw the prompts still waited on. */
  end(): void {
    for (const withdraw of this.waiting.values()) {
      withdraw.abort(new Error('the login ended'));
    }
  }

  /** Ask what `prompt` does; its answer is sent once it comes. */
  private ask(prompt: AuthPromptMessage): void {
    const {id} = prompt;
    const withdraw = new AbortController();
    this.waiting.set(id, withdraw);
    const fail = (error: unknown): void => {
      this.failed = {error};
      this.call.abort(error);
    };
    this.interaction.prompt(promptOf(prompt, withdraw.signal)).then(
      value => {
        if (!this.waiting.delete(id)) return;
        this.send(this.login, id, value).catch(fail);
      },
      (error: unknown) => {
        if (this.waiting.delete(id)) fail(error);
      },
    );
  }

  private withdraw(id: number): void {
    const withdraw = this.waiting.get(id);
    withdraw?.abort(new Error('the login no longer waits on it'));
    this.waiting.delete(id);
  }
}

function authTypeOf(method: AuthMethod): AuthType {
  return method === AuthMethod.OAUTH ? 'oauth' : 'api_key';
}

/** A way a provider's credentials are had, its label left out if empty. */
function authOf({
  method,
  name,
  loginLabel,
  login,
}: AuthOption): ProviderInfo['auth'][number] {
  const type = authTypeOf(method);
  if (loginLabel === '') return {method: type, name, login};
  return {method: type, name, loginLabel, login};
}

/** A login's question, as pi-ai has it, withdrawn as `signal` aborts. */
function promptOf(
  {kind, message, placeholder, options}: AuthPromptMessage,
  signal: AbortSignal,
): AuthPrompt {
  if (kind === PromptKind.SELECT) {
    return {type: 'select', message, options: options.map(optionOf), signal};
  }
  const prompt: Exclude<AuthPrompt, {type: 'select'}> = {
    type: typedAs(kind),
    message,
    signal,
  };
  if (placeholder !== '') prompt.placeholder = placeholder;
  return prompt;
}

/** What a question answered by typing is typed as; text, unless it says. */
function typedAs(kind: PromptKind): 'text' | 'secret' | 'manual_code' {
  if (kind === PromptKind.SECRET) return 'secret';
  if (kind === PromptKind.MANUAL_CODE) return 'manual_code';
  return 'text';
}

/** A choice of a login's question, as pi-ai has it. */
function optionOf({id, label, description}: PromptOption): {
  id: string;
  label: string;
  description?: string;
} {
  return description === '' ? {id, label} : {id, label, description};
}

/** A login's event, as pi-ai has it; none for one that says nothing. */
function eventOf({event}: AuthEventMessage): AuthEvent | undefined {
  switch (event.case) {
    case 'info': {
      const {message, links} = event.value;
      return {type: 'info', message, links: links.map(linkOf)};
    }
    case 'authUrl': {
      const {url, instructions} = event.value;
      return instructions === ''
        ? {type: 'auth_url', url}
        : {type: 'auth_url', url, instructions};
    }
    case 'deviceCode':
      return deviceCodeOf(event.value);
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

function linkOf({url, label}: AuthLink): {url: string; label?: string} {
  return label === '' ? {url} : {url, label};
}

function deviceCodeOf(code: DeviceCode): AuthEvent {
  const event: Extract<AuthEvent, {type: 'device_code'}> = {
    type: 'device_code',
    userCode: code.userCode,
    verificationUri: code.verificationUri,
  };
  if (code.openBrowserOnConfirm !== undefined) {
    event.openBrowserOnConfirm = code.openBrowserOnConfirm;
  }
  if (code.copyCodeOnConfirm !== undefined) {
    event.copyCodeOnConfirm = code.copyCodeOnConfirm;
  }
  if (code.intervalSeconds !== 0) event.intervalSeconds = code.intervalSeconds;
  if (code.expiresInSeconds !== 0) {
    event.expiresInSeconds = code.expiresInSeconds;
  }
  return event;
}
