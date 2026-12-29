/**
 * How a browser says its session (../sessions/sessions.ts): a cookie, which it
 * sends with every request to the gateway's host, whoever's page makes it.
 *
 * So a request that comes with one is taken as its user's only from the
 * gateway's own pages. The cookie's `SameSite` keeps other sites' away, but a
 * browser takes every port of a machine for one site, so where a request comes
 * from is checked too ({@link isFromElsewhere}).
 * @module @sleepymug/fleet-gateway/http/web-session
 */

import type {IncomingHttpHeaders} from 'node:http';

/** The cookie's name. Ports share cookies, so each gateway's has its own. */
export function cookieName(installation: string): string {
  return `fleet-session-${installation}`;
}

/** What `header`, a `cookie` header, says of the cookie `name`. */
export function cookieIn(
  header: string | undefined,
  name: string,
): string | undefined {
  const cookies = (header ?? '').split(';').map(cookie => cookie.trim());
  const said = cookies.find(cookie => cookie.startsWith(`${name}=`));
  const value = said?.slice(name.length + 1);
  return value === '' ? undefined : value;
}

/** What keeps `secret` in a browser until `expiresAt`, a `set-cookie`. */
export function cookieOf(
  name: string,
  secret: string,
  {expiresAt, secure}: {expiresAt: Date; secure: boolean},
): string {
  const attributes = [
    `${name}=${secret}`,
    'Path=/',
    `Expires=${expiresAt.toUTCString()}`,
    'HttpOnly',
    'SameSite=Strict',
  ];
  if (secure) attributes.push('Secure');
  return attributes.join('; ');
}

/** What drops the cookie `name` from a browser. */
export function noCookie(name: string): string {
  return cookieOf(name, '', {expiresAt: new Date(0), secure: false});
}

/**
 * Whether a request's headers say that a page of another origin's makes it. A
 * browser says where a request comes from, which no page can change, in
 * `sec-fetch-site`, or, for a WebSocket, and on plain HTTP off the loopback, in
 * `origin` alone. What says neither is no browser.
 */
export function isFromElsewhere(headers: IncomingHttpHeaders): boolean {
  const site = headers['sec-fetch-site'];
  if (site !== undefined) return site !== 'same-origin';
  const {origin} = headers;
  if (origin === undefined) return false;
  const host = headers[':authority'] ?? headers.host;
  return !URL.canParse(origin) || new URL(origin).host !== host;
}
