/**
 * Finds who calls on the clients' socket or over TCP, and who opens a tunnel or
 * a terminal there: the user of the token the call says (../users/users.ts), or
 * of the session its browser does (../sessions/sessions.ts).
 * @module @sleepymug/fleet-gateway/http/callers
 */

import type {IncomingHttpHeaders} from 'node:http';
import {Code, ConnectError} from '@connectrpc/connect';
import type {Request} from '@sleepymug/fleet-protocol/net';
import {tokenOf} from '@sleepymug/fleet-protocol/wire';
import type {Sessions} from '../sessions/sessions.ts';
import type {Principal} from '../users/principal.ts';
import type {Users} from '../users/users.ts';
import {messageOf} from '../util/error.ts';
import {cookieIn, isFromElsewhere} from './web-session.ts';

/** What the callers are found among. */
export interface CallersDeps {
  readonly users: Users;
  readonly sessions: Sessions;
  /** The name of the cookie a browser says its session in. */
  readonly sessionCookie: string;
}

/** Finds the principal of a client's call. */
export class Callers {
  constructor(
    private readonly deps: CallersDeps,
    private readonly log: (message: string) => void,
  ) {}

  /**
   * The principal of a call: that of its token, if it says one, else that of
   * its session. A call that says neither, or one of none, is refused
   * `unauthenticated`. If the lookup fails, the log has why, and the caller is
   * told only that it did.
   *
   * A session is taken of a `POST` alone, as every call of the web UI's is. A
   * browser shows what it `GET`s as a page of the gateway's, which may do all
   * the user may; and what is at a box's path, or a service's, is the box's to
   * say, or the service's.
   */
  async ofCall({
    method,
    headers,
  }: Pick<Request, 'method' | 'headers'>): Promise<Principal> {
    return method === 'POST'
      ? await this.ofBrowser(headers)
      : await this.ofToken(headers.authorization);
  }

  /** The principal of a terminal, which a browser opens with its session. */
  async ofTerminal(headers: IncomingHttpHeaders): Promise<Principal> {
    return await this.ofBrowser(headers);
  }

  /** The principal of a tunnel, which its token alone says. */
  async ofToken(authorization: string | undefined): Promise<Principal> {
    const token = tokenOf(authorization);
    if (token === '') throw unauthenticated();
    return await this.known(() => this.deps.users.authenticate(token));
  }

  /**
   * The principal of the token that `headers` say, or of the session, unless a
   * page of another site's says it.
   */
  private async ofBrowser(headers: IncomingHttpHeaders): Promise<Principal> {
    const {sessions, sessionCookie} = this.deps;
    if (tokenOf(headers.authorization) !== '') {
      return await this.ofToken(headers.authorization);
    }
    const secret = cookieIn(headers.cookie, sessionCookie);
    if (secret === undefined) throw unauthenticated();
    if (isFromElsewhere(headers)) throw fromElsewhere();
    return await this.known(() => sessions.authenticate(secret));
  }

  /** Whom `lookup` finds, refused if it finds none, or fails. */
  private async known(
    lookup: () => Promise<Principal | undefined>,
  ): Promise<Principal> {
    let principal: Principal | undefined;
    try {
      principal = await lookup();
    } catch (error) {
      this.log(`could not authenticate: ${messageOf(error)}`);
      throw new ConnectError(
        'fleet: the gateway could not authenticate the call',
        Code.Internal,
      );
    }
    if (principal === undefined) throw unauthenticated();
    return principal;
  }
}

/** A refusal: a page of another site's makes the call. */
export function fromElsewhere(): ConnectError {
  return new ConnectError(
    "fleet: another site's page makes the call",
    Code.PermissionDenied,
  );
}

/** A refusal: the call says no user's token. It says where one comes from. */
function unauthenticated(): ConnectError {
  return new ConnectError(
    "fleet: the call says no user's token: say one as its bearer. `fleet token create` makes one, `fleet user add` a new user's first, and `fleet-gateway init` the admin's",
    Code.Unauthenticated,
  );
}
