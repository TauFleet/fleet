/**
 * Finds who calls on the clients' socket or over TCP, and who opens a tunnel
 * there: the user of the token the call says (../users/users.ts).
 * @module @sleepymug/fleet-gateway/http/callers
 */

import {Code, ConnectError} from '@connectrpc/connect';
import {tokenOf} from '@sleepymug/fleet-protocol/wire';
import type {Principal} from '../users/principal.ts';
import type {Users} from '../users/users.ts';
import {messageOf} from '../util/error.ts';

/** Finds the principal of a client's call. */
export class Callers {
  constructor(
    private readonly users: Users,
    private readonly log: (message: string) => void,
  ) {}

  /**
   * The principal of a call whose `authorization` header is this one. A call
   * that says no token, or a token of none, is refused `unauthenticated`. If
   * the lookup fails, the log has why, and the caller is told only that it did.
   */
  async find(authorization: string | undefined): Promise<Principal> {
    const token = tokenOf(authorization);
    if (token === '') throw unauthenticated();
    let principal: Principal | undefined;
    try {
      principal = await this.users.authenticate(token);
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

/** A refusal: the call says no user's token. It says where one comes from. */
function unauthenticated(): ConnectError {
  return new ConnectError(
    "fleet: the call says no user's token: say one as its bearer. `fleet token create` makes one, `fleet user add` a new user's first, and `fleet-gateway init` the admin's",
    Code.Unauthenticated,
  );
}
