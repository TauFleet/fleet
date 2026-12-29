/**
 * fleet.gateway.v1's `Models`, served from the gateway's models
 * (../models/models.ts): the models the caller can use now, the providers
 * and whose credential the caller's calls of each use, a login relayed
 * (./logins.ts), and a logout, its user's credential, or the public one, a
 * holder's of `fleet:credentials.public` alone to set and drop
 * (../caps/caps.ts); and what was used, its user's, or, for a holder of
 * `fleet:users.admin`, every user's.
 * @module @sleepymug/fleet-gateway/api/models
 */

import type {MessageInitShape} from '@bufbuild/protobuf';
import {timestampDate} from '@bufbuild/protobuf/wkt';
import type {ConnectRouter} from '@connectrpc/connect';
import type {AuthType} from '@earendil-works/pi-ai';
import {
  AuthMethod,
  CredentialSource,
  type DayUsageSchema,
  Models,
  type ModelSchema,
  type ProviderSchema,
} from '@sleepymug/fleet-protocol/gateway';
import {principalOf} from '../users/principal.ts';
import type {FleetGateway} from '../gateway.ts';
import type {ModelInfo, ProviderInfo} from '../models/models.ts';
import type {DayUsage} from '../models/records.ts';
import {OWN_CAPS} from '../own/fleet.ts';
import {Logins} from './logins.ts';

/** The routes of `Models`, each call as `gateway` does it. */
export function modelsRoutes(
  gateway: FleetGateway,
): (router: ConnectRouter) => void {
  const logins = new Logins(gateway);
  return router =>
    router.service(Models, {
      list: async (_req, ctx) => {
        const models = await gateway.models.list(principalOf(ctx));
        return {models: models.map(modelOf)};
      },
      providers: async (_req, ctx) => {
        const providers = await gateway.models.providers(principalOf(ctx));
        return {providers: providers.map(providerOf)};
      },
      login: (req, ctx) => logins.run(req, ctx),
      answer: async (req, ctx) => {
        logins.answer(req, ctx);
        return {};
      },
      logout: async (req, ctx) => {
        const by = principalOf(ctx);
        if (req.public) {
          await gateway.caps.need(
            by,
            OWN_CAPS.publicCredentials,
            'dropping a public credential',
          );
        }
        await gateway.models.logout(by, req.provider, req.public);
        return {};
      },
      usage: async (req, ctx) => {
        const by = principalOf(ctx);
        if (req.all) {
          const what = "reading every user's usage";
          await gateway.caps.need(by, OWN_CAPS.users, what);
        }
        const since =
          req.since === undefined ? undefined : timestampDate(req.since);
        const whose = req.all ? undefined : by.user;
        const days = await gateway.models.usage.byDay(since, whose);
        return {days: days.map(dayOf)};
      },
    });
}

const METHODS: Readonly<Record<AuthType, AuthMethod>> = {
  api_key: AuthMethod.API_KEY,
  oauth: AuthMethod.OAUTH,
};

const SOURCES = {
  own: CredentialSource.OWN,
  public: CredentialSource.PUBLIC,
  none: CredentialSource.NONE,
} as const;

/** A model, as the API says it. */
function modelOf({id, model}: ModelInfo): MessageInitShape<typeof ModelSchema> {
  // What its provider is called with may hold a secret.
  const {headers: _headers, ...description} = model;
  return {id, description: JSON.stringify(description)};
}

/** A provider, as the API says it. */
function providerOf(
  provider: ProviderInfo,
): MessageInitShape<typeof ProviderSchema> {
  return {
    name: provider.name,
    title: provider.title,
    auth: provider.auth.map(option => ({
      method: METHODS[option.method],
      name: option.name,
      loginLabel: option.loginLabel ?? '',
      login: option.login,
    })),
    credential: SOURCES[provider.credential],
  };
}

/** What a user used of a model in a day, as the API says it. */
function dayOf(used: DayUsage): MessageInitShape<typeof DayUsageSchema> {
  return {
    day: used.day,
    user: used.user,
    model: `${used.provider}/${used.model}`,
    attempts: used.attempts,
    failed: used.failed,
    inputTokens: BigInt(used.input),
    outputTokens: BigInt(used.output),
    cacheReadTokens: BigInt(used.cacheRead),
    cacheWriteTokens: BigInt(used.cacheWrite),
    cost: used.cost,
  };
}
