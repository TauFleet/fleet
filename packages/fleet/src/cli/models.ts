/**
 * `fleet models`: the models one can use, and their providers, logged in to
 * and out of.
 * @module @sleepymug/fleet/cli/models
 */

import {parseArgs} from 'node:util';
import type {Fleet} from '../fleet.ts';
import type {AuthType, ModelInfo, ProviderInfo} from '../models.ts';
import {
  type Command,
  printJson,
  printTable,
  runVerb,
  UsageError,
  wantsJson,
  withClient,
} from './command.ts';
import {terminalInteraction} from './login.ts';

const VERBS: Readonly<Record<string, Command>> = {providers, login, logout};

/** The flag of each way of logging in. */
const FLAGS: Readonly<Record<AuthType, string>> = {
  api_key: '--api-key',
  oauth: '--oauth',
};

/** `fleet models`: the models, unless its first argument names a verb. */
export async function models(args: string[]): Promise<void> {
  const [verb] = args;
  if (verb === undefined || verb.startsWith('-')) {
    await list(args);
    return;
  }
  await runVerb('models', VERBS, args);
}

async function list(args: string[]): Promise<void> {
  const asJson = wantsJson('models', args);
  await withClient(async fleet => {
    const found = await fleet.models.list();
    if (asJson) {
      printJson(found);
      return;
    }
    printTable([['MODEL', 'CONTEXT', 'NAME'], ...found.map(modelRow)]);
  });
}

function modelRow({id, description}: ModelInfo): string[] {
  return [
    id,
    String(description.contextWindow ?? '-'),
    String(description.name ?? ''),
  ];
}

async function providers(args: string[]): Promise<void> {
  const asJson = wantsJson('models providers', args);
  await withClient(async fleet => {
    const found = await fleet.models.providers();
    if (asJson) {
      printJson(found);
      return;
    }
    printTable([
      ['PROVIDER', 'CREDENTIAL', 'LOGIN', 'WHAT IT IS'],
      ...found.map(providerRow),
    ]);
  });
}

function providerRow(provider: ProviderInfo): string[] {
  const flags = loginsOf(provider).map(option => FLAGS[option.method]);
  return [
    provider.name,
    provider.credential,
    flags.join(' ') || '-',
    provider.title,
  ];
}

/** The ways one logs in to `provider`. */
function loginsOf(provider: ProviderInfo): ProviderInfo['auth'] {
  return provider.auth.filter(option => option.login);
}

async function login(args: string[]): Promise<void> {
  const {values, positionals} = parseArgs({
    args,
    allowPositionals: true,
    options: {
      'api-key': {type: 'boolean'},
      oauth: {type: 'boolean'},
      public: {type: 'boolean'},
    },
  });
  const provider = oneProvider('login', positionals);
  const byKey = values['api-key'] === true;
  const byOauth = values.oauth === true;
  if (byKey && byOauth) {
    throw new UsageError('models login takes --api-key or --oauth, not both');
  }
  await withClient(async fleet => {
    let method: AuthType;
    if (byOauth) {
      method = 'oauth';
    } else if (byKey) {
      method = 'api_key';
    } else {
      method = await methodOf(fleet, provider);
    }
    const stored = await fleet.models.login(
      provider,
      method,
      terminalInteraction(),
      {public: values.public === true},
    );
    process.stdout.write(
      stored.public
        ? `set the public credential of ${stored.provider}\n`
        : `logged in to ${stored.provider}\n`,
    );
  });
}

/**
 * How `provider` is logged in to when the command line says not: the one
 * way it has.
 */
async function methodOf(fleet: Fleet, provider: string): Promise<AuthType> {
  const all = await fleet.models.providers();
  const found = all.find(({name}) => name === provider);
  if (found === undefined) throw new Error(`no provider ${provider}`);
  const ways = loginsOf(found);
  const [only] = ways;
  if (only === undefined) {
    throw new Error(
      `one logs in to ${provider} in no way; its credential is the gateway environment's`,
    );
  }
  if (ways.length > 1) {
    const choices = ways.map(
      way => `${FLAGS[way.method]} (${way.loginLabel ?? way.name})`,
    );
    throw new UsageError(
      `${provider} takes ${choices.join(' or ')}: say which`,
    );
  }
  return only.method;
}

async function logout(args: string[]): Promise<void> {
  const {values, positionals} = parseArgs({
    args,
    allowPositionals: true,
    options: {public: {type: 'boolean'}},
  });
  const provider = oneProvider('logout', positionals);
  await withClient(async fleet => {
    await fleet.models.logout(provider, {public: values.public === true});
  });
}

function oneProvider(verb: string, positionals: string[]): string {
  const [provider] = positionals;
  if (provider === undefined || positionals.length > 1) {
    throw new UsageError(`models ${verb} takes one provider`);
  }
  return provider;
}
