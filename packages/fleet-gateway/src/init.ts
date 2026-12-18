/**
 * `fleet-gateway init`: the gateway's first operator, and a client config on
 * this machine that reaches the gateway as it, so that every call, which
 * says a user's token, can be made from here.
 * @module @sleepymug/fleet-gateway/init
 */

import {
  loadClientConfig,
  writeClientConfig,
} from '@sleepymug/fleet-service-client/address';
import type {FileUsers} from './auth/file.ts';
import {OPERATOR} from './caps/caps.ts';

/** What `init` is given. */
export interface InitOptions {
  /** The users' file. */
  users: FileUsers;
  /** The operator, by its id: added, unless it is one already. */
  user: string;
  /** The gateway's clients' socket, the address the config says. */
  socket: string;
  /** The client's config file, written with the address and the token. */
  configFile: string;
}

/** What `init` did. */
export interface Initialized {
  /** Whether it added the operator, rather than found it. */
  added: boolean;
  /** The token's name, `init`, or `init-<n>` for the next one free. */
  tokenName: string;
}

/**
 * Make `user` an operator, granted `OPERATOR`, adding it unless it is one
 * already, make a token of its, and write the client config, its owner's
 * alone, saying the socket and that token. A config that holds a token
 * already is left as it is, and nothing is done; a user there that is no
 * operator is not made one.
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
  const entry = (await users.list()).find(each => each.id === user);
  if (
    entry !== undefined &&
    !('removed' in entry) &&
    !OPERATOR.every(cap => entry.grants.includes(cap))
  ) {
    throw new Error(
      `fleet: ${user} is a user, no operator: init another, or make it one with \`fleet-gateway user add ${user} --operator\``,
    );
  }
  const added = entry === undefined;
  if (added) await users.setUser(user, OPERATOR);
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
