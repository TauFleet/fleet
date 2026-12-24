/**
 * Who calls on the clients' socket, or over TCP, or opens a tunnel there: the
 * user whose token the call says, as the authenticator finds it.
 * @module @sleepymug/fleet-gateway/http/callers
 */

import {Code, ConnectError} from '@connectrpc/connect';
import {tokenOf} from '@sleepymug/fleet-protocol/wire';
import type {Authenticator} from '../auth/authenticator.ts';
import type {Principal, User} from '../auth/principal.ts';
import type {FleetGateway} from '../gateway.ts';
import {messageOf} from '../util/error.ts';

/** Finds the principal of a client's call. */
export class Callers {
  constructor(
    private readonly gateway: FleetGateway,
    private readonly authenticator: Authenticator,
    private readonly log: (message: string) => void,
  ) {}

  /**
   * The principal of a call, or a tunnel, as it says: undefined, refused
   * `unauthenticated`; an authenticator that fails is logged, its failure
   * no caller's to see.
   */
  async find(
    authorization: string | undefined,
  ): Promise<Principal | undefined> {
    try {
      const user = await this.userOf(authorization);
      if (user === undefined) return undefined;
      const admin = await this.authenticator.admin();
      await this.gateway.caps.know(user.id, admin);
      return {id: user.id};
    } catch (error) {
      this.log(`could not authenticate: ${messageOf(error)}`);
      throw new ConnectError(
        'fleet: the gateway could not authenticate the call',
        Code.Internal,
      );
    }
  }

  /**
   * Who a client's call is from: the user its bearer token is of, if the
   * authenticator knows it; undefined, for no token, a token none is of, or an
   * authorization that says no bearer token.
   */
  private async userOf(
    authorization: string | undefined,
  ): Promise<User | undefined> {
    const token = tokenOf(authorization);
    if (token === '') return undefined;
    return await this.authenticator.authenticate(token);
  }
}

/** Why a call with no principal is refused, and what it is to say. */
export function unauthenticated(): ConnectError {
  return new ConnectError(
    "fleet: the call says no user's token: say one as its bearer, made with `fleet-gateway token create`, or `fleet-gateway init`",
    Code.Unauthenticated,
  );
}
