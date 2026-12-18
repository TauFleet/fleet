/**
 * Capabilities (docs/fleet-gateway/caps.md): what a call may do, each one a
 * string, `<kind>` or `<kind>:<object>`, `*` for every object of its kind, as
 * the users' file, the gateway's API, its commands and a box's README say
 * them; each grants every operation on what it names.
 * @module @sleepymug/fleet-gateway/caps/caps
 */

import {Code, ConnectError} from '@connectrpc/connect';
import {BOX_ID, SERVICE_NAME} from '@sleepymug/fleet-protocol/wire';
import {IMAGE_NAME} from '../images/registry.ts';

/**
 * Each kind of capability: what it lets its holder do, and, for a kind of
 * many objects, what names one.
 */
export const KINDS: Readonly<
  Record<string, {readonly what: string; readonly object?: RegExp}>
> = {
  box: {
    what: 'a box, and the boxes it made, on down: getting, listing, watching, starting, stopping and removing them, their API and terminals',
    object: BOX_ID,
  },
  'boxes.create': {what: 'making boxes'},
  image: {
    what: 'an admitted image: listing it, and making boxes of it',
    object: IMAGE_NAME,
  },
  'images.admin': {what: 'checking, admitting and forgetting images'},
  service: {
    what: "a service, by its name, its holder's user's own, else the public one: calling it, and making boxes with it",
    object: SERVICE_NAME,
  },
  'services.serve': {
    what: "staging, uploading and serving a service, its user's own",
  },
  'services.public': {what: 'serving a public service'},
  tau: {
    what: "the gateway's own service tau: the agents of the tau backends among the services held",
  },
  models: {
    what: "calling models with its user's credentials, else the public ones, and listing them and their providers",
  },
  credentials: {what: 'logging its user in to providers, and out'},
  'credentials.public': {what: 'setting and dropping the public credentials'},
};

/** What the gateway's operators hold, which `--operator` grants a user. */
export const OPERATOR: readonly string[] = [
  'box:*',
  'images.admin',
  'services.public',
  'credentials.public',
];

/** What every user holds, beside what it is granted and what it owns. */
export const EVERY_USER: readonly string[] = [
  'boxes.create',
  'image:*',
  'services.serve',
  'tau',
  'models',
  'credentials',
];

/**
 * What is wrong with `text` as a capability: a kind none has, or an object
 * its kind does not name so; undefined for nothing.
 */
export function problemOf(text: string): string | undefined {
  const at = text.indexOf(':');
  const kind = at === -1 ? text : text.slice(0, at);
  const object = at === -1 ? undefined : text.slice(at + 1);
  const known = KINDS[kind];
  if (known === undefined) {
    return `no capability is ${JSON.stringify(text)}: its kind is one of ${Object.keys(KINDS).join(', ')}`;
  }
  if (known.object === undefined) {
    return object === undefined
      ? undefined
      : `the capability ${kind} names no object`;
  }
  if (object === undefined) {
    return `the capability ${kind} is ${kind}:<name>, or ${kind}:*`;
  }
  return object === '*' || known.object.test(object)
    ? undefined
    : `${JSON.stringify(object)} names no ${kind}`;
}

/**
 * Refuse `text`, `invalid_argument`, unless it is a capability.
 */
export function checkCap(text: string): void {
  const problem = problemOf(text);
  if (problem !== undefined) {
    throw new ConnectError(`fleet: ${problem}`, Code.InvalidArgument);
  }
}

/** Whether holding `held` holds `asked`: the same, or every one of its kind. */
export function covers(held: string, asked: string): boolean {
  if (held === asked) return true;
  const kind = held.endsWith(':*') ? held.slice(0, -1) : undefined;
  return kind !== undefined && asked.startsWith(kind);
}
