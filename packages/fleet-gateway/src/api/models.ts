/**
 * fleet.gateway.v1's `Models`, served from the gateway's models
 * (../models/models.ts): the models the caller can use now, the providers
 * and whose credential the caller's calls of each use, a login relayed, and a
 * logout, each for a caller that holds what it needs (../caps/access.ts):
 * `models` to call and list them, `credentials` to set and drop its user's
 * own credentials, and `credentials.public` the public ones.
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
  AuthPrompt as PiAuthPrompt,
  AuthType,
} from '@earendil-works/pi-ai';
import {
  AuthEventSchema,
  AuthMethod,
  CredentialSource,
  type LoginRequest,
  type LoginResponse,
  LoginResponseSchema,
  Models,
  PromptKind,
} from '@sleepymug/fleet-protocol/gateway';
import {principalOf, type Principal} from '../auth/principal.ts';
import type {FleetGateway} from '../gateway.ts';

/** The routes of `Models`, each call as `gateway` does it. */
export function modelsRoutes(
  gateway: FleetGateway,
): (router: ConnectRouter) => void {
  return router =>
    router.service(Models, {
      list: async (_req, ctx) => ({
        models: (await gateway.models.list(caller(gateway, ctx))).map(
          ({id, model}) => {
            // What its provider is called with may hold a secret.
            const {headers: _headers, ...description} = model;
            return {id, description: JSON.stringify(description)};
          },
        ),
      }),
      providers: async (_req, ctx) => ({
        providers: (await gateway.models.providers(caller(gateway, ctx))).map(
          provider => ({
            name: provider.name,
            title: provider.title,
            auth: provider.auth.map(option => ({
              method: METHODS[option.method],
              name: option.name,
              loginLabel: option.loginLabel ?? '',
              login: option.login,
            })),
            credential: SOURCES[provider.credential],
          }),
        ),
      }),
      login: (requests, ctx) => login(gateway, requests, ctx),
      logout: async (req, ctx) => {
        const by = principalOf(ctx);
        needCredentials(gateway, by, req.public, 'logging out of a provider');
        await gateway.models.logout(by, req.provider, req.public);
        return {};
      },
    });
}

/** Who calls, which must hold `models`. */
function caller(gateway: FleetGateway, ctx: HandlerContext): Principal {
  const by = principalOf(ctx);
  gateway.access(by).need('models', 'using models');
  return by;
}

/**
 * Refuse, unless `by` may set and drop its user's own credentials, or,
 * `isPublic`, the public ones; `what` says what it asked.
 */
function needCredentials(
  gateway: FleetGateway,
  by: Principal,
  isPublic: boolean,
  what: string,
): void {
  gateway
    .access(by)
    .need(isPublic ? 'credentials.public' : 'credentials', what);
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
    throw new ConnectError(
      'fleet: a login says what to log in to first',
      Code.InvalidArgument,
    );
  }
  const start = first.value.step.value;
  needCredentials(gateway, by, start.public, 'logging in to a provider');
  const method =
    start.method === AuthMethod.OAUTH
      ? 'oauth'
      : start.method === AuthMethod.API_KEY
        ? 'api_key'
        : undefined;
  if (method === undefined) {
    throw new ConnectError(
      'fleet: a login is by an API key or by OAuth',
      Code.InvalidArgument,
    );
  }
  const out = new Outbox<LoginResponse>();
  const send = (step: MessageInitShape<typeof LoginResponseSchema>['step']) => {
    out.push(create(LoginResponseSchema, {step}));
  };
  const asked = new Map<
    number,
    {resolve: (value: string) => void; reject: (error: unknown) => void}
  >();
  let prompts = 0;
  /** No more answers come: what is asked, and asked from now on, fails. */
  let closed: Error | undefined;
  const close = (error: Error): void => {
    closed = error;
    for (const {reject} of asked.values()) {
      reject(error);
    }
    asked.clear();
  };
  void (async () => {
    try {
      for (
        let next = await incoming.next();
        next.done !== true;
        next = await incoming.next()
      ) {
        if (next.value.step.case !== 'answer') {
          throw new ConnectError(
            'fleet: a login says what to log in to once',
            Code.InvalidArgument,
          );
        }
        const {prompt, value} = next.value.step.value;
        asked.get(prompt)?.resolve(value);
        asked.delete(prompt);
      }
      close(new Error('the client answers no more prompts'));
    } catch (error) {
      close(error instanceof Error ? error : new Error(String(error)));
    }
  })();
  const done = gateway.models
    .login(
      by,
      start.provider,
      method,
      {
        signal: ctx.signal,
        notify: event => {
          send({case: 'event', value: create(AuthEventSchema, eventOf(event))});
        },
        prompt: prompt =>
          new Promise<string>((resolve, reject) => {
            if (closed !== undefined) {
              reject(closed);
              return;
            }
            const id = ++prompts;
            asked.set(id, {resolve, reject});
            send({
              case: 'prompt',
              value: {
                id,
                kind: KINDS[prompt.type],
                message: prompt.message,
                placeholder:
                  prompt.type === 'select' ? '' : (prompt.placeholder ?? ''),
                options:
                  prompt.type === 'select'
                    ? prompt.options.map(option => ({
                        id: option.id,
                        label: option.label,
                        description: option.description ?? '',
                      }))
                    : [],
              },
            });
            prompt.signal?.addEventListener(
              'abort',
              () => {
                if (!asked.delete(id)) return;
                send({case: 'withdrawn', value: id});
                reject(prompt.signal?.reason);
              },
              {once: true},
            );
          }),
      },
      start.public,
    )
    .then(
      () => {
        send({
          case: 'done',
          value: {
            provider: start.provider,
            method: start.method,
            public: start.public,
          },
        });
        out.end();
      },
      (error: unknown) => {
        out.fail(error);
      },
    );
  try {
    yield* out;
  } finally {
    await done;
  }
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
            ...(event.openBrowserOnConfirm === undefined
              ? {}
              : {openBrowserOnConfirm: event.openBrowserOnConfirm}),
            ...(event.copyCodeOnConfirm === undefined
              ? {}
              : {copyCodeOnConfirm: event.copyCodeOnConfirm}),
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
