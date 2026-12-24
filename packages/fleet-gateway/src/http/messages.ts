/**
 * `POST /models/messages`, on the clients' socket and the TCP port, and on the
 * own socket of a box holding `fleet:call`: a call of
 * a model (../models/models.ts), in pi-ai's own wire, pi-messages, as pi-ai's
 * pi-messages client speaks it. The call is a JSON body, `{ model, context,
 * options }`, `model` being `<provider>/<id>`, saying the caller's token as
 * its bearer, as every client's call does, a box's call saying none it reads,
 * and, in `fleet-run`, the tau run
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
import type {Principal} from '../auth/principal.ts';
import type {FleetGateway} from '../gateway.ts';
import type {CallEvent, MessagesRequest} from '../models/models.ts';
import {messageOf} from '../util/error.ts';
import {refusalOf} from './failed.ts';

/** Where in the models' wire a model is called. */
const MESSAGES = '/messages';

/**
 * Serve a call at `path` of the models' wire, from whom `principal` gives, a
 * client, the user its token is of, or a box; it throws the call's refusal,
 * which the caller is told as this wire has it.
 */
export function messages(
  gateway: FleetGateway,
  principal: () => Principal,
  path: string,
  req: Request,
  response: Response,
  log: (message: string) => void,
): void {
  // Both Node's responses take what is written here alike.
  const res = response as ServerResponse;
  const signal = givenUp(res);
  void answer(gateway, principal, path, req, res, signal).catch(
    (error: unknown) => {
      // A caller gone, as one given up while it waits for a lane, is told
      // nothing.
      if (signal.aborted) {
        res.destroy();
        return;
      }
      refuse(res, error, log);
    },
  );
}

/** Make the call, and answer it with its events. */
async function answer(
  gateway: FleetGateway,
  principal: () => Principal,
  path: string,
  req: Request,
  res: ServerResponse,
  signal: AbortSignal,
): Promise<void> {
  const by = principal();
  checkCall(path, req);
  const request = requestOf(await bodyOf(req));
  const header = req.headers[HEADERS.run];
  const run = typeof header === 'string' ? header : undefined;
  const {models} = gateway;
  const events = await models.call(by, request, {run, signal});
  res.writeHead(200, {
    'content-type': 'text/event-stream',
    'cache-control': 'no-cache',
  });
  await send(res, events, models.heartbeatMs);
  res.end();
}

/** Refuse what is no call of a model, by its path and its method. */
function checkCall(path: string, req: Request): void {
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
}

/** Send a call's events, and a comment every `heartbeatMs` until they end. */
async function send(
  res: ServerResponse,
  events: AsyncIterable<CallEvent>,
  heartbeatMs: number,
): Promise<void> {
  const write = (text: string): void => {
    if (!res.writableEnded && !res.destroyed) res.write(text);
  };
  const heartbeat = setInterval(() => {
    write(':\n\n');
  }, heartbeatMs);
  heartbeat.unref();
  try {
    for await (const event of events) {
      const data = JSON.stringify(piEventOf(event));
      write(`data: ${data}\n\n`);
    }
  } finally {
    clearInterval(heartbeat);
  }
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
  return {
    model,
    context: context as MessagesRequest['context'],
    options: optionsOf((options ?? {}) as SimpleStreamOptions),
  };
}

/** The options a call may say, of all pi-ai has. */
const OPTIONS = [
  'temperature',
  'maxTokens',
  'reasoning',
  'cacheRetention',
  'sessionId',
  'toolChoice',
] as const;

/** Those of a call's options it may say, none there that it does not say. */
function optionsOf(options: SimpleStreamOptions): MessagesRequest['options'] {
  const said = OPTIONS.filter(name => options[name] !== undefined);
  return Object.fromEntries(said.map(name => [name, options[name]]));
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
  const refusal = refusalOf(error, 'a call of a model', log);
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

type EventOf<Type extends CallEvent['type']> = Extract<CallEvent, {type: Type}>;

/**
 * A call's event, as pi-messages sends it: what its client builds the
 * response from again, the response so far left out; an `error`'s failure
 * beside pi-messages' own fields. What it does not have is undefined, which
 * its JSON leaves out.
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
    case 'text_end':
      return textEnd(event);
    case 'thinking_end':
      return thinkingEnd(event);
    case 'toolcall_start':
      return toolCallStart(event);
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
        errorMessage: event.error.errorMessage,
        ...ending(event.error),
        failure: event.failure,
      };
    default:
      throw new TypeError(
        `no response event ${JSON.stringify(event satisfies never)}`,
      );
  }
}

function textEnd({
  contentIndex,
  content,
  partial,
}: EventOf<'text_end'>): WireEvent {
  const block = partial.content[contentIndex];
  const contentSignature =
    block?.type === 'text' ? block.textSignature : undefined;
  return {type: 'text_end', contentIndex, content, contentSignature};
}

function thinkingEnd({
  contentIndex,
  content,
  partial,
}: EventOf<'thinking_end'>): WireEvent {
  const block = partial.content[contentIndex];
  const thinking = block?.type === 'thinking' ? block : undefined;
  return {
    type: 'thinking_end',
    contentIndex,
    content,
    contentSignature: thinking?.thinkingSignature,
    redacted: thinking?.redacted,
  };
}

function toolCallStart({
  contentIndex,
  partial,
}: EventOf<'toolcall_start'>): WireEvent {
  const block = partial.content[contentIndex];
  const {id, name} = block?.type === 'toolCall' ? block : {id: '', name: ''};
  return {type: 'toolcall_start', contentIndex, id, toolName: name};
}

/** What a response's last event says of it besides its usage. */
function ending({
  responseId,
  responseModel,
  providerThinkingLevel,
}: EventOf<'done'>['message']): Pick<
  Extract<PiMessagesEvent, {type: 'done'}>,
  'responseId' | 'responseModel' | 'providerThinkingLevel'
> {
  return {responseId, responseModel, providerThinkingLevel};
}
