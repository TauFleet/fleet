/**
 * `fleet-gateway init`: a token of the gateway's admin, who is added if there
 * is none, in a client config on this machine. Every call says a user's token,
 * so this is what the first call is made with. It opens the gateway's database
 * itself, so it is refused while a gateway runs.
 * @module @sleepymug/fleet-gateway/init
 */

import {
  loadClientConfig,
  writeClientConfig,
} from '@sleepymug/fleet-service-client/address';
import {Database} from './db/database.ts';
import type {FleetPaths} from './home.ts';
import {systemPlatform} from './platform.ts';
import {Users} from './users/users.ts';

/** What {@link makeAdmin} did. */
export interface AdminMade {
  /** Whether it added the admin, rather than found it. */
  readonly added: boolean;
  /** The token's name, `init`, or `init-<n>` for the next one free. */
  readonly tokenName: string;
  /** The token, said this once. */
  readonly token: string;
}

/**
 * Make a token of the admin `user`, in the home of `paths`. It is added as the
 * first admin if there is none. It is refused if the admin is another, and
 * while a gateway runs in the home.
 */
export async function makeAdmin(
  paths: Pick<FleetPaths, 'database'>,
  user: string,
): Promise<AdminMade> {
  const db = await Database.open(paths.database);
  try {
    const users = new Users(
      db,
      systemPlatform(() => {}),
    );
    const admin = await users.admin();
    if (admin !== undefined && admin.id !== user) {
      throw new Error(
        `fleet: the gateway's admin is ${admin.id}: run \`fleet-gateway init ${admin.id}\`, and, as it, once the gateway runs, make ${user} the admin with \`fleet user admin ${user}\``,
      );
    }
    if (admin === undefined) await users.addAdmin(user);
    const tokenName = await freeTokenName(users, user);
    const token = await users.createToken(user, tokenName);
    return {added: admin === undefined, tokenName, token};
  } finally {
    await db.close();
  }
}

/** The first of `init`, `init-2` and on that no token of `user`'s has. */
async function freeTokenName(users: Users, user: string): Promise<string> {
  const tokens = await users.tokens(user);
  const taken = new Set(tokens.map(({name}) => name));
  let name = 'init';
  for (let n = 2; taken.has(name); n++) {
    name = `init-${n}`;
  }
  return name;
}

/** What `init` is given. */
export interface InitOptions {
  /** The places in the gateway's home. */
  paths: Pick<FleetPaths, 'database' | 'socket'>;
  /** The admin, by its id. */
  user: string;
  /** The client's config file, written with the address and the token. */
  configFile: string;
}

/**
 * Make a token of the admin `user`, as {@link makeAdmin} does, and write the
 * client config with it and the gateway's clients' socket. If the config holds
 * a token already, it is refused, and nothing is done.
 */
export async function init({
  paths,
  user,
  configFile,
}: InitOptions): Promise<Omit<AdminMade, 'token'>> {
  if (loadClientConfig(configFile).token !== undefined) {
    throw new Error(
      `fleet: the config ${configFile} holds a token already, which init does not overwrite: make another as its user with \`fleet token create\`, or name another config in $FLEET_CONFIG`,
    );
  }
  const {token, ...made} = await makeAdmin(paths, user);
  await writeClientConfig(configFile, {address: paths.socket, token});
  return made;
}
