/**
 * The gateway's HTTP/2 surface, as its ends meet on it: the paths a call goes
 * to, the headers that say what the gateway alone may say, and the tunnels, the
 * connections a service's server or a box's helper dials and then serves over,
 * the gateway calling it.
 *
 * - `/fleet.gateway.v1.<Service>/<Method>`: the gateway's own API.
 * - `/boxes/<id>/fleet.box.v1.Box/<Method>`: a box's API, which the gateway
 *   carries to the box's helper.
 * - `/services/<name>/<package>.<Service>/<Method>`: a service, which the
 *   gateway carries to its server, saying who calls in {@link HEADERS}.caller.
 * - {@link MESSAGES_PATH}: a call of a model, in pi-ai's own wire,
 *   pi-messages, which the gateway serves itself, the run it is for in
 *   {@link HEADERS}.run, its stream saying it is alive every {@link
 *   MODELS_HEARTBEAT_MS}, and why it failed, if it did, a {@link
 *   ModelFailure}.
 * - {@link TUNNEL_PATH}: a tunnel, a WebSocket speaking {@link
 *   TUNNEL_PROTOCOL}.
 * - {@link terminalPath}: a terminal in a box, a WebSocket speaking {@link
 *   TERMINAL_PROTOCOL}.
 * - {@link WEB_PATH}: the web UI, on the TCP port alone.
 * @module @sleepymug/fleet-protocol/wire
 */

import {
  create,
  fromBinary,
  type MessageInitShape,
  toBinary,
} from '@bufbuild/protobuf';
import {type Caller, CallerSchema} from './gateway.ts';

/** The version of the helper's side of its tunnel, which the gateway checks. */
export const HELPER_PROTOCOL = 1;

/**
 * Where a tunnel is opened: a WebSocket, by an HTTP/1.1 upgrade or an HTTP/2
 * extended CONNECT.
 */
export const TUNNEL_PATH = '/fleet/tunnel';

/** The WebSocket subprotocol a tunnel speaks: HTTP/2, the dialer serving it. */
export const TUNNEL_PROTOCOL = 'fleet-tunnel';

/**
 * The WebSocket subprotocol a terminal speaks, for a browser, which cannot
 * make the call `fleet.box.v1.Box.Terminal`, a stream both ways: the messages
 * of that call, each behind its size, a varint, as protobuf delimits them; the
 * bounds of the WebSocket's own messages mean nothing.
 */
export const TERMINAL_PROTOCOL = 'fleet-terminal';

/** Where the web UI is served, on the gateway's TCP port. */
export const WEB_PATH = '/ui/';

/** What a tunnel serves: a service's calls, or a box's. */
export type TunnelKind = 'service' | 'box';

/** The headers of fleet's own. */
export const HEADERS = {
  /** A tunnel's kind, {@link TunnelKind}. */
  tunnel: 'fleet-tunnel',
  /** A service's tunnel: the service's name. */
  service: 'fleet-service',
  /** A service's tunnel: the digest of the spec it serves, as staged. */
  spec: 'fleet-spec',
  /** A service's tunnel: the service's id, {@link SERVICE_ID}; none without. */
  serviceId: 'fleet-service-id',
  /** A box's tunnel: {@link HELPER_PROTOCOL}. */
  helperProtocol: 'fleet-helper-protocol',
  /**
   * A call the gateway carries to a service: who calls, a {@link Caller}, in
   * binary, base64.
   */
  caller: 'fleet-caller-bin',
  /** A refused tunnel: why, a `Reason`'s name. */
  reason: 'fleet-reason',
  /**
   * A call of a model, at {@link MESSAGES_PATH}: the tau run it is for, as
   * the gateway's service `tau` names it, `<service>/<id>`.
   */
  run: 'fleet-run',
} as const;

/**
 * What a box's helper says on each of its calls of the gateway, its tunnel and
 * those it carries from its programs: its box's token.
 */
export function bearer(token: string): string {
  return `Bearer ${token}`;
}

/**
 * The token an `authorization` header gives, as {@link bearer} says it, its
 * scheme in any case (RFC 7235); empty for none, or a header that says no
 * bearer token.
 */
export function tokenOf(authorization: string | undefined): string {
  return /^Bearer +(\S+) *$/iu.exec(authorization ?? '')?.[1] ?? '';
}

/** A service's name: lowercase letters, digits and hyphens, a letter first. */
export const SERVICE_NAME: RegExp = /^[a-z][a-z0-9-]*$/u;

/**
 * A service's id, which its server gives, the same for as long as it is the
 * same service: letters, digits, `.`, `_` and `-`.
 */
export const SERVICE_ID: RegExp = /^[A-Za-z0-9._-]+$/u;

/**
 * The gateway's own service `fleet`, which no server serves: a box holding
 * its `call` has the fleet SDK and the command `fleet`, and its programs call
 * the gateway's API, its models and the box API of the boxes the box manages,
 * on the box's own socket, as the box.
 */
export const FLEET_SERVICE = 'fleet';

/**
 * A class of caps' name in its service: lowercase letters, digits, `.`, `_`
 * and `-`, a letter first.
 */
export const CAP_CLASS: RegExp = /^[a-z][a-z0-9._-]{0,63}$/u;

/** A service's own class `call`: calling it, and its client in a box. */
export const CALL_CAP = 'call';

/** A cap, by its parts: its service, its class, and its param, if any. */
export interface CapName {
  readonly service: string;
  readonly class: string;
  readonly param?: string;
}

/**
 * The cap `name` names, `<service>:<class>` or `<service>:<class>/<param>`,
 * its param not empty, any text without whitespace, `/` too; undefined for a
 * name of none.
 */
export function parseCap(name: string): CapName | undefined {
  const colon = name.indexOf(':');
  if (colon < 0) return undefined;
  const service = name.slice(0, colon);
  const rest = name.slice(colon + 1);
  const slash = rest.indexOf('/');
  const of = slash < 0 ? rest : rest.slice(0, slash);
  const param = slash < 0 ? undefined : rest.slice(slash + 1);
  if (
    !SERVICE_NAME.test(service) ||
    !CAP_CLASS.test(of) ||
    (param !== undefined && !/^\S+$/u.test(param))
  ) {
    return undefined;
  }
  return param === undefined
    ? {service, class: of}
    : {service, class: of, param};
}

/** A cap's name, as {@link parseCap} reads it. */
export function capName({service, class: of, param}: CapName): string {
  return param === undefined ? `${service}:${of}` : `${service}:${of}/${param}`;
}

/** A box's id: `box-` and 16 hex digits. */
export const BOX_ID: RegExp = /^box-[0-9a-f]{16}$/u;

/** Where a service's calls go. */
export function servicePath(name: string): string {
  return `/services/${name}`;
}

/** Where a box's calls go. */
export function boxPath(id: string): string {
  return `/boxes/${id}`;
}

/** Where a terminal in a box is opened, a WebSocket. */
export function terminalPath(id: string): string {
  return `${boxPath(id)}/terminal`;
}

/** The box whose terminal `path` opens; none for another path. */
export function terminalBoxOf(path: string): string | undefined {
  const id = /^\/boxes\/([^/]*)\/terminal$/u.exec(path)?.[1];
  return id !== undefined && BOX_ID.test(id) ? id : undefined;
}

/**
 * The base of the gateway's models' wire, pi-messages, as a pi-messages
 * client is given it, which calls {@link MESSAGES_PATH}.
 */
export const MODELS_PATH = '/models';

/**
 * Where a model is called, in pi-ai's own wire, pi-messages: `POST`, its
 * answer a stream of server-sent events.
 */
export const MESSAGES_PATH = '/models/messages';

/**
 * How often, at least, the gateway says something on a call of a model's
 * stream, at {@link MESSAGES_PATH}, from its answer to its end: when it has
 * no event to send, as while the call waits for a lane, for its provider, or
 * to try its provider again, an SSE comment, `:`, which a pi-messages client
 * passes over. A caller that hears nothing for longer knows the connection is
 * gone.
 */
export const MODELS_HEARTBEAT_MS = 15_000;

/**
 * What a failure of a model's call is, as a Connect code's name:
 * `unavailable`, its provider failed, or could not be reached, and may answer
 * later; `deadline_exceeded`, its provider fell silent mid-response, or let
 * the request time out; `resource_exhausted`, its provider limited the
 * caller's calls, for now, or, said as the `quota` reason, until its account
 * is topped up or its plan resets; `invalid_argument`, its provider refused
 * the request as it is, or, as the `context_overflow` reason, as longer than
 * the model's context window; `not_found`, its provider has no such model;
 * `unauthenticated` and `permission_denied`, its provider refused the
 * credential; `internal`, the gateway failed; `unknown`, none of these is
 * known.
 */
export type ModelFailureCode =
  | 'unavailable'
  | 'deadline_exceeded'
  | 'resource_exhausted'
  | 'invalid_argument'
  | 'not_found'
  | 'unauthenticated'
  | 'permission_denied'
  | 'internal'
  | 'unknown';

/** What a failure's code alone does not say. */
export type ModelFailureReason = 'quota' | 'context_overflow';

/**
 * Why a call of a model failed, which the gateway says beside pi-messages'
 * own fields on the `error` event that ends a call's stream, as `failure`.
 * The gateway tries its provider again itself while none of the response
 * has reached the caller; once some has, a failure that trying again may
 * mend is the caller's to try again, with what it has thrown away.
 */
export interface ModelFailure {
  readonly code: ModelFailureCode;
  readonly reason?: ModelFailureReason;
  /**
   * Whether the caller may make the call again: only for a failure that
   * trying again may mend, which the gateway did not try again itself, as
   * some of the response had reached the caller; never for one it gave up
   * on.
   */
  readonly retry: boolean;
  /** How long the provider asked the caller to wait before it asks again. */
  readonly retryAfterMs?: number;
  /** The provider's HTTP status, if it answered with an error. */
  readonly status?: number;
  /** The provider's id of its answer, if it said one. */
  readonly requestId?: string;
  /** How many times the gateway asked the provider. */
  readonly attempts: number;
}

/**
 * Where a call goes, by its path: a service's, a box's, the gateway's own
 * API, or its models' wire.
 */
export type Route =
  | {kind: 'service'; name: string; path: string}
  | {kind: 'box'; box: string; path: string}
  | {kind: 'gateway'; path: string}
  | {kind: 'models'; path: string};

/**
 * Where a call to `path` goes, the rest of the path what its server is asked; a
 * service or box not named rightly goes nowhere.
 */
export function routeOf(path: string): Route | undefined {
  const match = /^\/(services|boxes)\/([^/]*)(\/.*)$/u.exec(path);
  if (match === null) {
    if (path.startsWith('/fleet.gateway.v1.')) return {kind: 'gateway', path};
    if (path.startsWith(`${MODELS_PATH}/`)) {
      return {kind: 'models', path: path.slice(MODELS_PATH.length)};
    }
    return undefined;
  }
  const [, kind, name = '', rest = ''] = match;
  if (kind === 'services') {
    return SERVICE_NAME.test(name)
      ? {kind: 'service', name, path: rest}
      : undefined;
  }
  return BOX_ID.test(name) ? {kind: 'box', box: name, path: rest} : undefined;
}

/** A caller as the header carries it. */
export function encodeCaller(
  caller: MessageInitShape<typeof CallerSchema>,
): string {
  return Buffer.from(
    toBinary(CallerSchema, create(CallerSchema, caller)),
  ).toString('base64');
}

/** The caller a header says. */
export function decodeCaller(value: string): Caller {
  return fromBinary(CallerSchema, Buffer.from(value, 'base64'));
}
