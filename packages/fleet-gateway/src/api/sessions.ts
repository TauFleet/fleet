/**
 * fleet.gateway.v1's `Sessions`, served from the gateway's sessions
 * (../sessions/sessions.ts): a person signs in, and gets a cookie; signs out;
 * asks who it is; and sets its password. A box does none of it: a prompt may
 * steer it, and its owner's password would let it do all its owner may.
 * @module @sleepymug/fleet-gateway/api/sessions
 */

import {timestampFromDate} from '@bufbuild/protobuf/wkt';
import {
  Code,
  ConnectError,
  type ConnectRouter,
  createContextKey,
  type HandlerContext,
} from '@connectrpc/connect';
import {Sessions, type SignInRequest} from '@sleepymug/fleet-protocol/gateway';
import type {FleetGateway} from '../gateway.ts';
import {cookieIn, cookieOf, noCookie} from '../http/web-session.ts';
import type {SignedIn} from '../sessions/sessions.ts';
import {PRINCIPAL, principalOf} from '../users/principal.ts';

/** Whether a call came over TLS, so that its cookie need go over no other. */
export const IS_SECURE: ReturnType<typeof createContextKey<boolean>> =
  createContextKey<boolean>(false);

/** The path of `Sessions.SignIn`, the one call made as no one. */
export const SIGN_IN_PATH: string = `/${Sessions.typeName}/${Sessions.method.signIn.name}`;

/** The routes of `Sessions`, each call as `gateway` does it. */
export function sessionsRoutes(
  gateway: FleetGateway,
): (router: ConnectRouter) => void {
  const {sessions, sessionCookie, users} = gateway;
  const secretIn = (ctx: HandlerContext): string | undefined =>
    cookieIn(ctx.requestHeader.get('cookie') ?? undefined, sessionCookie);
  return router =>
    router.service(Sessions, {
      signIn: async (req, ctx) => {
        if (ctx.values.get(PRINCIPAL)?.box !== undefined) throw notABoxs();
        const {user, secret, expiresAt} = await signedIn(gateway, req);
        const secure = ctx.values.get(IS_SECURE);
        const cookie = cookieOf(sessionCookie, secret, {expiresAt, secure});
        ctx.responseHeader.append('set-cookie', cookie);
        return {user, expiresAt: timestampFromDate(expiresAt)};
      },
      signOut: async (_req, ctx) => {
        clientOf(ctx);
        const secret = secretIn(ctx);
        if (secret !== undefined) await sessions.signOut(secret);
        ctx.responseHeader.append('set-cookie', noCookie(sessionCookie));
        return {};
      },
      whoAmI: async (_req, ctx) => {
        const user = clientOf(ctx);
        const admin = await users.admin();
        const hasPassword = await sessions.hasPassword(user);
        return {user, admin: admin?.id === user, hasPassword};
      },
      setPassword: async ({password}, ctx) => {
        await sessions.setPassword(clientOf(ctx), password, secretIn(ctx));
        return {};
      },
    });
}

/** Sign in with what `req` says. */
async function signedIn(
  {sessions}: FleetGateway,
  {with: said}: SignInRequest,
): Promise<SignedIn> {
  switch (said.case) {
    case 'password':
      return await sessions.signInWithPassword(
        said.value.user,
        said.value.password,
      );
    case 'token':
      return await sessions.signInWithToken(said.value.trim());
    default:
      throw new ConnectError(
        'fleet: one signs in with a password, or with a token',
        Code.InvalidArgument,
      );
  }
}

/** The user whose client makes the call; a box is refused. */
function clientOf(ctx: HandlerContext): string {
  const {user, box} = principalOf(ctx);
  if (box !== undefined) throw notABoxs();
  return user;
}

/** A refusal: a box makes the call. */
function notABoxs(): ConnectError {
  return new ConnectError(
    "fleet: sessions and passwords are a client's, not a box's",
    Code.PermissionDenied,
  );
}
