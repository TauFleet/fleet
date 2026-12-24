/**
 * `fleet-gateway init`: the gateway's admin, and a client config on
 * this machine that reaches the gateway as it, so that every call, which
 * says a user's token, can be made from here.
 * @module @sleepymug/fleet-gateway/init
 */

import {
  loadClientConfig,
  writeClientConfig,
} from '@sleepymug/fleet-service-client/address';
import type {FileUsers} from './auth/file.ts';

/** What `init` is given. */
export interface InitOptions {
  /** The users' file. */
  users: FileUsers;
  /** The admin, by its id: added, unless it is there. */
  user: string;
  /** The gateway's clients' socket, the address the config says. */
  socket: string;
  /** The client's config file, written with the address and the token. */
  configFile: string;
}

/** What `init` did. */
export interface Initialized {
  /** Whether it added the admin, rather than found it. */
  added: boolean;
  /** The token's name, `init`, or `init-<n>` for the next one free. */
  tokenName: string;
}

/**
 * Make `user` the gateway's admin, adding it unless it is there, make a token
 * of its, and write the client config, its owner's alone, saying the socket
 * and that token. A config that holds a token already is left as it is, and
 * nothing is done; nor is anything, for a gateway whose admin is another.
 */
export async function init({
  users,
  user,
  socket,
  configFile,
}: InitOptions): Promise<Initialized> {
  if (loadClientConfig(configFile).token !== undefined) {
    throw new Error(
      `fleet: the config ${configFile} holds a token already, which init does not overwrite: make one with \`fleet-gateway token create\`, or name another config in $FLEET_CONFIG`,
    );
  }
  const admin = await users.admin();
  if (admin !== undefined && admin !== user) {
    throw new Error(
      `fleet: the gateway's admin is ${admin}: init it, or make ${user} the admin with \`fleet-gateway user add ${user} --admin\``,
    );
  }
  const known = await users.list();
  const entry = known.find(each => each.id === user);
  const added = entry === undefined;
  await users.setUser(user, true);
  const taken = new Set(
    entry === undefined || 'removed' in entry
      ? []
      : entry.tokens.map(token => token.name),
  );
  let tokenName = 'init';
  for (let n = 2; taken.has(tokenName); n++) {
    tokenName = `init-${n}`;
  }
  const token = await users.createToken(user, tokenName);
  await writeClientConfig(configFile, {address: socket, token});
  return {added, tokenName};
}
