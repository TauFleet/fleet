/**
 * fleet.gateway.v1's `Models`, served from the gateway's models
 * (../models/models.ts): the models the caller can use now, the providers
 * and whose credential the caller's calls of each use, a login relayed, and a
 * logout, its user's credential, or the public one, a holder's of
 * `fleet:credentials.public` alone to set and drop (../caps/caps.ts).
 * @module @sleepymug/fleet-gateway/api/models
 */

import {create, type MessageInitShape} from '@bufbuild/protobuf';
import {
  Code,
  ConnectError,
  type ConnectRouter,
  type HandlerContext,
} from '@connectrpc/connect';
import type {
  AuthEvent as PiAuthEvent,
  AuthInteraction,
  AuthPrompt as PiAuthPrompt,
  AuthType,
} from '@earendil-works/pi-ai';
import {
  AuthEventSchema,
  AuthMethod,
  type AuthPromptSchema,
  CredentialSource,
  type LoginRequest,
  type LoginResponse,
  LoginResponseSchema,
  type LoginStart,
  Models,
  type ModelSchema,
  PromptKind,
  type ProviderSchema,
} from '@sleepymug/fleet-protocol/gateway';
import {principalOf} from '../users/principal.ts';
import type {FleetGateway} from '../gateway.ts';
import type {ModelInfo, ProviderInfo} from '../models/models.ts';
import {OWN_CAPS} from '../own/fleet.ts';

/** The routes of `Models`, each call as `gateway` does it. */
export function modelsRoutes(
  gateway: FleetGateway,
): (router: ConnectRouter) => void {
  return router =>
    router.service(Models, {
      list: async (_req, ctx) => {
        const models = await gateway.models.list(principalOf(ctx));
        return {models: models.map(modelOf)};
      },
      providers: async (_req, ctx) => {
        const providers = await gateway.models.providers(principalOf(ctx));
        return {providers: providers.map(providerOf)};
      },
      login: (requests, ctx) => login(gateway, requests, ctx),
      logout: async (req, ctx) => {
        const by = principalOf(ctx);
        if (req.public) {
          await gateway.caps.need(
            by,
            OWN_CAPS.publicCredentials,
            'dropping a public credential',
          );
        }
        await gateway.models.logout(by, req.provider, req.public);
        return {};
      },
    });
}

const METHODS: Readonly<Record<AuthType, AuthMethod>> = {
  api_key: AuthMethod.API_KEY,
  oauth: AuthMethod.OAUTH,
};

const SOURCES = {
  own: CredentialSource.OWN,
  public: CredentialSource.PUBLIC,
  none: CredentialSource.NONE,
} as const;

const KINDS: Readonly<Record<PiAuthPrompt['type'], PromptKind>> = {
  text: PromptKind.TEXT,
  secret: PromptKind.SECRET,
  select: PromptKind.SELECT,
  manual_code: PromptKind.MANUAL_CODE,
};

/** A model, as the API says it. */
function modelOf({id, model}: ModelInfo): MessageInitShape<typeof ModelSchema> {
  // What its provider is called with may hold a secret.
  const {headers: _headers, ...description} = model;
  return {id, description: JSON.stringify(description)};
}

/** A provider, as the API says it. */
function providerOf(
  provider: ProviderInfo,
): MessageInitShape<typeof ProviderSchema> {
  return {
    name: provider.name,
    title: provider.title,
    auth: provider.auth.map(option => ({
      method: METHODS[option.method],
      name: option.name,
      loginLabel: option.loginLabel ?? '',
      login: option.login,
    })),
    credential: SOURCES[provider.credential],
  };
}

/**
 * A login, relayed: pi-ai's login of the provider the first request names,
 * each event it tells and prompt it asks sent to the client, each prompt
 * answered by the client's answer of its id, a prompt the login no longer
 * waits on withdrawn, and the credential stored last; the call cancelled,
 * the login is.
 */
async function* login(
  gateway: FleetGateway,
  requests: AsyncIterable<LoginRequest>,
  ctx: HandlerContext,
): AsyncGenerator<LoginResponse> {
  const by = principalOf(ctx);
  const incoming = requests[Symbol.asyncIterator]();
  const first = await incoming.next();
  if (first.done === true || first.value.step.case !== 'start') {
    throw invalid('a login says what to log in to first');
  }
  const start = first.value.step.value;
  if (start.public) {
    await gateway.caps.need(
      by,
      OWN_CAPS.publicCredentials,
      'setting a public credential',
    );
  }
  const method = methodOf(start.method);
  const relay = new LoginRelay();
  void relay.takeAnswers(incoming);
  const done = gateway.models
    .login(
      by,
      start.provider,
      method,
      relay.interaction(ctx.signal),
      start.public,
    )
    .then(
      () => {
        relay.finish(start);
      },
      (error: unknown) => {
        relay.fail(error);
      },
    );
  try {
    yield* relay.responses;
  } finally {
    await done;
  }
}

/** The way to log in a request says, as pi-ai has it. */
function methodOf(method: AuthMethod): AuthType {
  switch (method) {
    case AuthMethod.OAUTH:
      return 'oauth';
    case AuthMethod.API_KEY:
      return 'api_key';
    default:
      throw invalid('a login is by an API key or by OAuth');
  }
}

/** What a prompt of a login waits on: the client's answer, or a failure. */
interface Asked {
  resolve: (answer: string) => void;
  reject: (error: unknown) => void;
}

/** A login between pi-ai, which tells and asks, and the client. */
class LoginRelay {
  /** What the client is sent, until the login ends or fails. */
  readonly responses = new Outbox<LoginResponse>();
  /** The prompts the client has not answered, by their ids. */
  private readonly asked = new Map<number, Asked>();
  private prompts = 0;
  /** No more answers come: what is asked, and asked from now on, fails. */
  private closed: Error | undefined;

  /**
   * The relay as pi-ai's login takes it, given up by `signal`: an object of
   * its own properties, which pi-ai copies.
   */
  interaction(signal: AbortSignal): AuthInteraction {
    return {
      signal,
      notify: event => {
        const value = create(AuthEventSchema, eventOf(event));
        this.send({case: 'event', value});
      },
      prompt: prompt =>
        new Promise<string>((resolve, reject) => {
          this.ask(prompt, {resolve, reject});
        }),
    };
  }

  /** Take the client's answers as they come, until no more do. */
  async takeAnswers(incoming: AsyncIterator<LoginRequest>): Promise<void> {
    try {
      for (;;) {
        const next = await incoming.next();
        if (next.done === true) break;
        this.answer(next.value);
      }
      this.close(new Error('the client answers no more prompts'));
    } catch (error) {
      this.close(error instanceof Error ? error : new Error(String(error)));
    }
  }

  /** Say that what `start` asked is done, last. */
  finish({provider, method, public: isPublic}: LoginStart): void {
    this.send({case: 'done', value: {provider, method, public: isPublic}});
    this.responses.end();
  }

  /** Fail the call as the login did. */
  fail(error: unknown): void {
    this.responses.fail(error);
  }

  private send(
    step: MessageInitShape<typeof LoginResponseSchema>['step'],
  ): void {
    this.responses.push(create(LoginResponseSchema, {step}));
  }

  /** Ask the client `prompt`, unless no more answers come. */
  private ask(prompt: PiAuthPrompt, asked: Asked): void {
    if (this.closed !== undefined) {
      asked.reject(this.closed);
      return;
    }
    const id = ++this.prompts;
    this.asked.set(id, asked);
    this.send({case: 'prompt', value: promptOf(id, prompt)});
    const withdraw = (): void => {
      if (!this.asked.delete(id)) return;
      this.send({case: 'withdrawn', value: id});
      asked.reject(prompt.signal?.reason);
    };
    prompt.signal?.addEventListener('abort', withdraw, {once: true});
  }

  private answer({step}: LoginRequest): void {
    if (step.case !== 'answer') {
      throw invalid('a login says what to log in to once');
    }
    const {prompt, value} = step.value;
    this.asked.get(prompt)?.resolve(value);
    this.asked.delete(prompt);
  }

  private close(error: Error): void {
    this.closed = error;
    for (const {reject} of this.asked.values()) {
      reject(error);
    }
    this.asked.clear();
  }
}

/** A refusal: the call is not a login, as `why` says. */
function invalid(why: string): ConnectError {
  return new ConnectError(`fleet: ${why}`, Code.InvalidArgument);
}

/** A pi-ai login's prompt, as the API says it, by `id`. */
function promptOf(
  id: number,
  prompt: PiAuthPrompt,
): MessageInitShape<typeof AuthPromptSchema> {
  const asked = {id, kind: KINDS[prompt.type], message: prompt.message};
  if (prompt.type !== 'select') {
    return {...asked, placeholder: prompt.placeholder ?? ''};
  }
  const options = prompt.options.map(option => ({
    id: option.id,
    label: option.label,
    description: option.description ?? '',
  }));
  return {...asked, options};
}

/** A pi-ai login's event, as the API says it. */
function eventOf(event: PiAuthEvent): MessageInitShape<typeof AuthEventSchema> {
  switch (event.type) {
    case 'info':
      return {
        event: {
          case: 'info',
          value: {
            message: event.message,
            links: (event.links ?? []).map(link => ({
              url: link.url,
              label: link.label ?? '',
            })),
          },
        },
      };
    case 'auth_url':
      return {
        event: {
          case: 'authUrl',
          value: {url: event.url, instructions: event.instructions ?? ''},
        },
      };
    case 'device_code':
      return {
        event: {
          case: 'deviceCode',
          value: {
            userCode: event.userCode,
            verificationUri: event.verificationUri,
            openBrowserOnConfirm: event.openBrowserOnConfirm,
            copyCodeOnConfirm: event.copyCodeOnConfirm,
            intervalSeconds: event.intervalSeconds ?? 0,
            expiresInSeconds: event.expiresInSeconds ?? 0,
          },
        },
      };
    case 'progress':
      return {event: {case: 'progress', value: event.message}};
    default:
      throw new TypeError(
        `no login event ${JSON.stringify(event satisfies never)}`,
      );
  }
}

/** What a call sends, pushed as it comes, until it ends or fails. */
class Outbox<T> implements AsyncIterable<T> {
  private readonly queue: T[] = [];
  private wake: (() => void) | undefined;
  private ended = false;
  private failure: {error: unknown} | undefined;

  push(item: T): void {
    this.queue.push(item);
    this.notify();
  }

  end(): void {
    this.ended = true;
    this.notify();
  }

  fail(error: unknown): void {
    this.failure = {error};
    this.notify();
  }

  async *[Symbol.asyncIterator](): AsyncGenerator<T> {
    for (;;) {
      const item = this.queue.shift();
      if (item !== undefined) {
        yield item;
        continue;
      }
      if (this.failure !== undefined) throw this.failure.error;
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
