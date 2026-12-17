/**
 * `POST /models/messages`, on the clients' socket and the TCP port: a call of
 * a model (../models/models.ts), in pi-ai's own wire, pi-messages, as pi-ai's
 * pi-messages client speaks it. The call is a JSON body, `{ model, context,
 * options }`, `model` being `<provider>/<id>`, saying the caller's token as
 * its bearer, as every client's call does, and, in `fleet-run`, the tau run
 * it is for, if it is for one. The answer is a stream of server-sent events,
 * each a pi-messages event as JSON, the last `done` or `error`, which says
 * why the call failed, `failure`, as fleet-protocol's wire has it; and, while
 * the stream is open, an SSE comment every heartbeat, which a pi-messages
 * client passes over, so that its caller tells a call that waits from one
 * whose connection is gone. A call refused before the stream is answered
 * with its HTTP status and `{ error: { message, code } }`, as the client reads
 * it, its code a Connect code's name.
 * @module @sleepymug/fleet-gateway/http/messages
 */

import type {ServerResponse} from 'node:http';
import {Code, ConnectError} from '@connectrpc/connect';
import {
  codeToHttpStatus,
  codeToString,
} from '@connectrpc/connect/protocol-connect';
import type {PiMessagesEvent, SimpleStreamOptions} from '@earendil-works/pi-ai';
import {HEADERS, type ModelFailure} from '@sleepymug/fleet-protocol/wire';
import type {Request, Response} from '@sleepymug/fleet-protocol/net';
import type {User} from '../auth/principal.ts';
import type {FleetGateway} from '../gateway.ts';
import type {CallEvent, MessagesRequest} from '../models/models.ts';
import {messageOf} from '../util/error.ts';

/** Where in the models' wire a model is called. */
const MESSAGES = '/messages';

/**
 * Serve a call at `path` of the models' wire, from `principal`, the user its
 * token is of, or none.
 */
export function messages(
  gateway: FleetGateway,
  principal: User | undefined,
  path: string,
  req: Request,
  response: Response,
  log: (message: string) => void,
): void {
  // Both Node's responses take what is written here alike.
  const res = response as ServerResponse;
  const signal = givenUp(res);
  void (async () => {
    try {
      if (principal === undefined) {
        throw new ConnectError(
          "fleet: the call says no user's token: say one as its bearer, made with `fleet-gateway token create`, or `fleet-gateway init`",
          Code.Unauthenticated,
        );
      }
      if (new URL(path, 'http://fleet').pathname !== MESSAGES) {
        throw new ConnectError(
          `fleet: nothing is at ${req.url ?? ''}; a model is called at /models${MESSAGES}`,
          Code.NotFound,
        );
      }
      if (req.method !== 'POST') {
        throw new ConnectError(
          `fleet: a model is called with POST, not ${req.method ?? ''}`,
          Code.InvalidArgument,
        );
      }
      const request = requestOf(await bodyOf(req));
      const run = req.headers[HEADERS.run];
      const events = await gateway.models.call(principal, request, {
        ...(typeof run === 'string' ? {run} : {}),
        signal,
      });
      res.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-cache',
      });
      const send = (text: string): void => {
        if (!res.writableEnded && !res.destroyed) res.write(text);
      };
      const heartbeat = setInterval(() => {
        send(':\n\n');
      }, gateway.models.heartbeatMs);
      heartbeat.unref();
      try {
        for await (const event of events) {
          send(`data: ${JSON.stringify(piEventOf(event))}\n\n`);
        }
      } finally {
        clearInterval(heartbeat);
      }
      res.end();
    } catch (error) {
      // A caller gone, as one given up while it waits for a lane, is told
      // nothing.
      if (signal.aborted) {
        res.destroy();
        return;
      }
      refuse(res, error, log);
    }
  })();
}

/**
 * A signal that aborts once the response is closed, as when the caller is
 * gone before its answer ended; after it ended, it aborts nothing still
 * running.
 */
function givenUp(res: ServerResponse): AbortSignal {
  const controller = new AbortController();
  res.once('close', () => {
    controller.abort(new Error('the caller is gone'));
  });
  return controller.signal;
}

/** What the call sent, whole. */
async function bodyOf(req: Request): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** The call a body says, as pi-messages's client sends it. */
function requestOf(body: string): MessagesRequest {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch (error) {
    throw invalid(`its body is no JSON: ${messageOf(error)}`);
  }
  const {model, context, options} = (parsed ?? {}) as {
    model?: unknown;
    context?: unknown;
    options?: unknown;
  };
  if (typeof model !== 'string') throw invalid('it names no model');
  if (
    typeof context !== 'object' ||
    context === null ||
    !Array.isArray((context as {messages?: unknown}).messages)
  ) {
    throw invalid('its context has no messages');
  }
  if (
    options !== undefined &&
    (typeof options !== 'object' || options === null || Array.isArray(options))
  ) {
    throw invalid('its options are no mapping');
  }
  const {
    temperature,
    maxTokens,
    reasoning,
    cacheRetention,
    sessionId,
    toolChoice,
  } = (options ?? {}) as SimpleStreamOptions;
  return {
    model,
    context: context as MessagesRequest['context'],
    options: {
      ...(temperature === undefined ? {} : {temperature}),
      ...(maxTokens === undefined ? {} : {maxTokens}),
      ...(reasoning === undefined ? {} : {reasoning}),
      ...(cacheRetention === undefined ? {} : {cacheRetention}),
      ...(sessionId === undefined ? {} : {sessionId}),
      ...(toolChoice === undefined ? {} : {toolChoice}),
    },
  };
}

/** A refusal: the call is not one, as `why` says. */
function invalid(why: string): ConnectError {
  return new ConnectError(
    `fleet: the call is no pi-messages call: ${why}`,
    Code.InvalidArgument,
  );
}

/**
 * Answer a call refused, before its stream, as pi-messages's client reads it:
 * its HTTP status, and `{ error: { message, code } }`; a failure that is no
 * ConnectError is the gateway's own, logged, and said to be internal alone.
 */
function refuse(
  res: ServerResponse,
  error: unknown,
  log: (message: string) => void,
): void {
  const refusal =
    error instanceof ConnectError
      ? error
      : new ConnectError('fleet: the gateway failed', Code.Internal);
  if (!(error instanceof ConnectError)) {
    log(
      `a call of a model failed: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`,
    );
  }
  if (res.headersSent) {
    res.destroy();
    return;
  }
  res.writeHead(codeToHttpStatus(refusal.code), {
    'content-type': 'application/json',
  });
  res.end(
    JSON.stringify({
      error: {message: refusal.rawMessage, code: codeToString(refusal.code)},
    }),
  );
}

/** A pi-messages event as the gateway sends it, an `error` with its failure. */
type WireEvent =
  | Exclude<PiMessagesEvent, {type: 'error'}>
  | (Extract<PiMessagesEvent, {type: 'error'}> & {failure: ModelFailure});

/**
 * A call's event, as pi-messages sends it: what its client builds the
 * response from again, the response so far left out; an `error`'s failure
 * beside pi-messages' own fields.
 */
function piEventOf(event: CallEvent): WireEvent {
  switch (event.type) {
    case 'start':
      return {type: 'start'};
    case 'text_start':
    case 'thinking_start':
      return {type: event.type, contentIndex: event.contentIndex};
    case 'text_delta':
    case 'thinking_delta':
    case 'toolcall_delta':
      return {
        type: event.type,
        contentIndex: event.contentIndex,
        delta: event.delta,
      };
    case 'text_end': {
      const block = event.partial.content[event.contentIndex];
      return {
        type: 'text_end',
        contentIndex: event.contentIndex,
        content: event.content,
        ...(block?.type === 'text' && block.textSignature !== undefined
          ? {contentSignature: block.textSignature}
          : {}),
      };
    }
    case 'thinking_end': {
      const block = event.partial.content[event.contentIndex];
      return {
        type: 'thinking_end',
        contentIndex: event.contentIndex,
        content: event.content,
        ...(block?.type === 'thinking' && block.thinkingSignature !== undefined
          ? {contentSignature: block.thinkingSignature}
          : {}),
        ...(block?.type === 'thinking' && block.redacted !== undefined
          ? {redacted: block.redacted}
          : {}),
      };
    }
    case 'toolcall_start': {
      const block = event.partial.content[event.contentIndex];
      return {
        type: 'toolcall_start',
        contentIndex: event.contentIndex,
        id: block?.type === 'toolCall' ? block.id : '',
        toolName: block?.type === 'toolCall' ? block.name : '',
      };
    }
    case 'toolcall_end':
      return {
        type: 'toolcall_end',
        contentIndex: event.contentIndex,
        toolCall: event.toolCall,
      };
    case 'done':
      return {
        type: 'done',
        // The gateway asks no response deferred.
        reason: event.reason as Extract<
          PiMessagesEvent,
          {type: 'done'}
        >['reason'],
        usage: event.message.usage,
        ...ending(event.message),
      };
    case 'error':
      return {
        type: 'error',
        reason: event.reason,
        usage: event.error.usage,
        ...(event.error.errorMessage === undefined
          ? {}
          : {errorMessage: event.error.errorMessage}),
        ...ending(event.error),
        failure: event.failure,
      };
    default:
      throw new TypeError(
        `no response event ${JSON.stringify(event satisfies never)}`,
      );
  }
}

/** What a response's last event says of it besides its usage. */
function ending(
  message: Extract<CallEvent, {type: 'done'}>['message'],
): Pick<
  Extract<PiMessagesEvent, {type: 'done'}>,
  'responseId' | 'responseModel' | 'providerThinkingLevel'
> {
  return {
    ...(message.responseId === undefined
      ? {}
      : {responseId: message.responseId}),
    ...(message.responseModel === undefined
      ? {}
      : {responseModel: message.responseModel}),
    ...(message.providerThinkingLevel === undefined
      ? {}
      : {providerThinkingLevel: message.providerThinkingLevel}),
  };
}
