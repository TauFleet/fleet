/**
 * The logins to models' providers that clients make through the gateway, each
 * pi-ai's, which tells and asks. What it says is the answer to the client's
 * `Models.Login`, a stream; what the client answers comes as calls of its own,
 * `Models.Answer`, since a browser cannot send as it receives.
 * @module @sleepymug/fleet-gateway/api/logins
 */

import {create, type MessageInitShape} from '@bufbuild/protobuf';
import {Code, ConnectError, type HandlerContext} from '@connectrpc/connect';
import type {
  AuthEvent as PiAuthEvent,
  AuthInteraction,
  AuthPrompt as PiAuthPrompt,
  AuthType,
} from '@earendil-works/pi-ai';
import {
  type AnswerRequest,
  AuthEventSchema,
  AuthMethod,
  type AuthPromptSchema,
  type LoginRequest,
  type LoginResponse,
  LoginResponseSchema,
  PromptKind,
} from '@sleepymug/fleet-protocol/gateway';
import type {FleetGateway} from '../gateway.ts';
import {OWN_CAPS} from '../own/fleet.ts';
import {principalOf, type Principal} from '../users/principal.ts';

const KINDS: Readonly<Record<PiAuthPrompt['type'], PromptKind>> = {
  text: PromptKind.TEXT,
  secret: PromptKind.SECRET,
  select: PromptKind.SELECT,
  manual_code: PromptKind.MANUAL_CODE,
};

/** A login under way. */
interface UnderWay {
  /** Whose it is, who alone answers it: a box is not its owner. */
  readonly by: Principal;
  readonly relay: LoginRelay;
}

/** The logins under way. */
export class Logins {
  private readonly underWay = new Map<string, UnderWay>();
  private logins = 0;

  constructor(private readonly gateway: FleetGateway) {}

  /**
   * Log in as `req` says: the login's id first, then what it tells and asks,
   * and the credential stored last. The call cancelled, the login is.
   */
  async *run(
    req: LoginRequest,
    ctx: HandlerContext,
  ): AsyncGenerator<LoginResponse> {
    const by = principalOf(ctx);
    const {caps, models} = this.gateway;
    if (req.public) {
      const what = 'setting a public credential';
      await caps.need(by, OWN_CAPS.publicCredentials, what);
    }
    const method = methodOf(req.method);
    const id = String(++this.logins);
    const relay = new LoginRelay(id);
    this.underWay.set(id, {by, relay});
    ctx.signal.addEventListener('abort', () => {
      relay.giveUp();
    });
    const interaction = relay.interaction(ctx.signal);
    const done = models
      .login(by, req.provider, method, interaction, req.public)
      .then(
        () => {
          relay.finish(req);
        },
        (error: unknown) => {
          relay.fail(error);
        },
      );
    try {
      yield* relay.responses;
    } finally {
      this.underWay.delete(id);
      await done;
    }
  }

  /** Answer a prompt of a login of the caller's. */
  answer({login, prompt, value}: AnswerRequest, ctx: HandlerContext): void {
    const found = this.underWay.get(login);
    const {user, box} = principalOf(ctx);
    if (found?.by.user !== user || found.by.box !== box) {
      throw new ConnectError(
        `fleet: no login ${login} is under way`,
        Code.NotFound,
      );
    }
    found.relay.answer(prompt, value);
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
      throw new ConnectError(
        'fleet: a login is by an API key or by OAuth',
        Code.InvalidArgument,
      );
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

  /** @param id - the login's, which the client is told first. */
  constructor(id: string) {
    this.send({case: 'login', value: id});
  }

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
          signal.throwIfAborted();
          this.ask(prompt, {resolve, reject});
        }),
    };
  }

  /** Answer the prompt `id`; not read if the login no longer waits on it. */
  answer(id: number, value: string): void {
    this.asked.get(id)?.resolve(value);
    this.asked.delete(id);
  }

  /** The client is gone: fail what it was asked. */
  giveUp(): void {
    for (const {reject} of this.asked.values()) {
      reject(new Error('the client answers no more prompts'));
    }
    this.asked.clear();
  }

  /** Say that what `req` asked is done, last. */
  finish({provider, method, public: isPublic}: LoginRequest): void {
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

  private ask(prompt: PiAuthPrompt, asked: Asked): void {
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
