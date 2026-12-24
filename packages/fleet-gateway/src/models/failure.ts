/**
 * Why an attempt at a model's provider failed (./models.ts), from what the
 * gateway saw of it: the provider's answer, its HTTP status and headers, as
 * pi-ai's `onResponse` gives them, if it answered with an error; whether it
 * fell silent mid-response, as the gateway's own watch saw; and, for what
 * neither says, pi-ai's own reading of how its response ended, whether it
 * overflowed the model's context window, `isContextOverflow`, and whether its
 * failure is one trying again may mend, `isRetryableAssistantError`, which
 * read the message pi-ai flattens a provider's failure to, as nothing else is
 * left of it. A status the provider answered with, and its `x-should-retry`,
 * say more than that message, and come first.
 * @module @sleepymug/fleet-gateway/models/failure
 */

import {
  isContextOverflow,
  isRetryableAssistantError,
  type AssistantMessage,
  type ProviderResponse,
} from '@earendil-works/pi-ai';
import type {ModelFailure} from '@sleepymug/fleet-protocol/wire';

/** What the gateway saw of an attempt that failed. */
export interface Attempted {
  /** How its response ended, as pi-ai has it. */
  readonly message: AssistantMessage;
  /**
   * The provider's answer, its status and headers, if it answered, as pi-ai's
   * `onResponse` gives it.
   */
  readonly response?: ProviderResponse;
  /** Whether it fell silent mid-response, and was given up. */
  readonly stalled: boolean;
  /** The model's context window. */
  readonly contextWindow: number;
}

/** An attempt's failure as the gateway says it, and whether it may pass. */
export type Classified = Omit<ModelFailure, 'retry' | 'attempts'> & {
  /** Whether trying again may mend it. */
  readonly transient: boolean;
};

/**
 * Why an attempt failed: one that fell silent, `deadline_exceeded`; one
 * pi-ai says overflowed the context window; then, if the provider answered
 * with an error, by its status, its `x-should-retry` saying whether trying
 * again may mend it, if it says; else as pi-ai reads its message.
 * @param now - the time, for a `retry-after` that names one.
 */
export function classify(attempted: Attempted, now: Date): Classified {
  const {message, response, stalled, contextWindow} = attempted;
  const header = headerOf(response);
  const said = saidBy(response, header, now);
  if (stalled) {
    return {code: 'deadline_exceeded', transient: true, ...said};
  }
  if (isContextOverflow(message, contextWindow)) {
    return {
      code: 'invalid_argument',
      reason: 'context_overflow',
      transient: false,
      ...said,
    };
  }
  if (said.status === undefined) {
    return isRetryableAssistantError(message)
      ? {code: 'unavailable', transient: true, ...said}
      : {code: 'unknown', transient: false, ...said};
  }
  const classified = {...byStatus(said.status, message), ...said};
  const shouldRetry = header('x-should-retry');
  return shouldRetry === 'true' || shouldRetry === 'false'
    ? {...classified, transient: shouldRetry === 'true'}
    : classified;
}

/**
 * What the provider's answer says of a failure: its status, if it is an
 * error's, the request's id, and, of an error, how long to wait.
 */
function saidBy(
  response: ProviderResponse | undefined,
  header: (name: string) => string | undefined,
  now: Date,
): Pick<Classified, 'status' | 'requestId' | 'retryAfterMs'> {
  const requestId = header('request-id') ?? header('x-request-id');
  if (response === undefined || response.status < 400) return {requestId};
  return {
    status: response.status,
    requestId,
    retryAfterMs: retryAfterOf(header, now),
  };
}

/**
 * A provider's error, by its HTTP status, as the providers' own SDKs try
 * again: a request that timed out, a conflict, a limit and a server's
 * failure; a limit pi-ai says is no passing one, its account's quota or plan,
 * is not.
 */
function byStatus(
  status: number,
  message: AssistantMessage,
): Pick<Classified, 'code' | 'reason' | 'transient'> {
  switch (status) {
    case 401:
      return {code: 'unauthenticated', transient: false};
    case 403:
      return {code: 'permission_denied', transient: false};
    case 402:
      return {code: 'resource_exhausted', reason: 'quota', transient: false};
    case 429:
      return isRetryableAssistantError(message)
        ? {code: 'resource_exhausted', transient: true}
        : {code: 'resource_exhausted', reason: 'quota', transient: false};
    case 404:
      return {code: 'not_found', transient: false};
    case 408:
      return {code: 'deadline_exceeded', transient: true};
    case 409:
      return {code: 'unavailable', transient: true};
    default:
      return status >= 500
        ? {code: 'unavailable', transient: true}
        : {code: 'invalid_argument', transient: false};
  }
}

/** A header of the provider's answer, by its name in any case, if it has it. */
function headerOf(
  response: ProviderResponse | undefined,
): (name: string) => string | undefined {
  const headers = new Map(
    Object.entries(response?.headers ?? {}).map(([name, value]) => [
      name.toLowerCase(),
      value,
    ]),
  );
  return name => {
    const value = headers.get(name)?.trim();
    return value === undefined || value === '' ? undefined : value;
  };
}

/**
 * How long the provider asked to be left before it is asked again, in
 * milliseconds: its `retry-after-ms`, else its `retry-after`, seconds or a
 * date; none for what is neither, or no wait.
 */
function retryAfterOf(
  header: (name: string) => string | undefined,
  now: Date,
): number | undefined {
  const inMs = header('retry-after-ms');
  if (inMs !== undefined) {
    const ms = Number(inMs);
    if (Number.isFinite(ms) && ms > 0) return Math.ceil(ms);
  }
  const after = header('retry-after');
  if (after === undefined) return undefined;
  const seconds = Number(after);
  const ms = Number.isNaN(seconds)
    ? Date.parse(after) - now.getTime()
    : seconds * 1000;
  return Number.isFinite(ms) && ms > 0 ? Math.ceil(ms) : undefined;
}
