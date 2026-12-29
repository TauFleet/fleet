import assert from 'node:assert/strict';
import {scryptSync} from 'node:crypto';
import {test, type TestContext} from 'node:test';
import {echoService, sayRoutes, withUsers} from '../test.util.ts';
import type {TestGateway} from '../testing.ts';
import {Passwords} from './passwords.ts';

/** What a browser gets of a call. */
interface Answer {
  status: number;
  /** The cookie it sets, as a later call says it; empty for one dropped. */
  cookie: string | undefined;
  body: Record<string, unknown>;
}

/** Call `path` over TCP, as a browser does, from a page of the gateway's. */
async function post(
  {tcp = ''}: TestGateway,
  path: string,
  body: object,
  {cookie = '', origin = tcp}: {cookie?: string; origin?: string} = {},
): Promise<Answer> {
  const response = await fetch(`${tcp}${path}`, {
    method: 'POST',
    headers: {'content-type': 'application/json', cookie, origin},
    body: JSON.stringify(body),
  });
  return {
    status: response.status,
    cookie: response.headers.get('set-cookie')?.split(';')[0],
    body: (await response.json()) as Record<string, unknown>,
  };
}

const API = '/fleet.gateway.v1.Sessions';
const PASSWORD = 'correct horse';

/** Sign in, and say the cookie. */
async function signIn(
  gateway: TestGateway,
  body: object = {password: {user: 'alice', password: PASSWORD}},
): Promise<string> {
  const {status, cookie} = await post(gateway, `${API}/SignIn`, body);
  assert.equal(status, 200);
  return cookie ?? '';
}

/** Who a cookie's calls are of; none for a session that ended. */
async function whoIs(gateway: TestGateway, cookie: string): Promise<unknown> {
  const {body} = await post(gateway, `${API}/WhoAmI`, {}, {cookie});
  return body.user;
}

/** Alice with her password, and what else {@link withUsers} opens. */
async function opened(t: TestContext): ReturnType<typeof withUsers> {
  const users = await withUsers(t);
  await users.alice.sessions.setPassword({password: PASSWORD});
  return users;
}

test('a user signs in with its password, and its browser calls as it until it signs out', async t => {
  const {gateway} = await opened(t);
  const cookie = await signIn(gateway);
  const {body} = await post(gateway, `${API}/WhoAmI`, {}, {cookie});
  assert.deepEqual(body, {user: 'alice', hasPassword: true});
  const boxes = '/fleet.gateway.v1.Boxes/List';
  assert.equal((await post(gateway, boxes, {}, {cookie})).status, 200);

  await gateway.restart();
  assert.equal(await whoIs(gateway, cookie), 'alice');
  await post(gateway, `${API}/SignOut`, {}, {cookie});
  assert.equal(await whoIs(gateway, cookie), undefined);
});

test('a wrong password, and a user without one, are refused alike', async t => {
  const {gateway} = await opened(t);
  const answers = await Promise.all(
    ['alice', 'carol', 'nobody'].map(user =>
      post(gateway, `${API}/SignIn`, {password: {user, password: 'a guess'}}),
    ),
  );
  for (const {status, cookie, body} of answers) {
    assert.equal(status, 401);
    assert.equal(cookie, undefined);
    assert.equal(body.message, 'fleet: no user has that id and password');
  }
});

test("a session is taken from the gateway's own pages alone", async t => {
  const {gateway} = await opened(t);
  const cookie = await signIn(gateway);
  const origin = 'http://127.0.0.1:1';
  const path = `${API}/WhoAmI`;
  const {status} = await post(gateway, path, {}, {cookie, origin});
  assert.equal(status, 403);
});

test('a session is not taken of what a browser shows as a page, as a box may answer one', async t => {
  const {gateway, alice} = await opened(t);
  const {id} = await alice.create();
  const cookie = await signIn(gateway);
  for (const path of [
    `/boxes/${id}/fleet.box.v1.Box/page`,
    '/services/echo/page',
    '/services/tau/tau.v1.Runs/List',
  ]) {
    const {status} = await fetch(`${gateway.tcp}${path}`, {headers: {cookie}});
    assert.equal(status, 401, path);
  }
});

test('a session signed in with a token ends as the token is removed', async t => {
  const {gateway, carol} = await opened(t);
  const {token} = await carol.users.createToken({name: 'first'});
  const cookie = await signIn(gateway, {token});
  assert.equal(await whoIs(gateway, cookie), 'carol');
  await carol.users.removeToken({name: 'first'});
  assert.equal(await whoIs(gateway, cookie), undefined);
});

test("a password set ends its user's other sessions, and signs in from then on", async t => {
  const {gateway} = await opened(t);
  const other = await signIn(gateway);
  const cookie = await signIn(gateway);
  const password = 'battery staple';
  await post(gateway, `${API}/SetPassword`, {password}, {cookie});
  assert.equal(await whoIs(gateway, cookie), 'alice');
  assert.equal(await whoIs(gateway, other), undefined);
  await signIn(gateway, {password: {user: 'alice', password}});
});

test("a removed user's sessions end", async t => {
  const {gateway, bob} = await opened(t);
  const cookie = await signIn(gateway);
  await bob.users.remove({user: 'alice'});
  assert.equal(await whoIs(gateway, cookie), undefined);
});

test('a service a browser calls is told its user, and not its session', async t => {
  const {gateway, alice} = await opened(t);
  const echo = await echoService();
  const said: Array<string | null> = [];
  const routes = sayRoutes(echo, async ({text}, {requestHeader}) => {
    said.push(requestHeader.get('cookie'));
    return {text};
  });
  await alice.serve({...echo, routes});
  const cookie = await signIn(gateway);
  const path = '/services/echo/echo.v1.Echo/Say';
  const {body} = await post(gateway, path, {text: 'hi'}, {cookie});
  assert.equal(body.text, 'hi');
  assert.deepEqual(said, [null]);
});

test("a box sets no password of its owner's", async t => {
  const {gateway} = await opened(t);
  const box = await gateway.box({grant: ['fleet:call']});
  const program = [
    "import {Fleet} from '@sleepymug/fleet'",
    'const fleet = await Fleet.connect()',
    "await fleet.sessions.setPassword({password: 'a box wants in'})",
  ].join('\n');
  await assert.rejects(box.run(program), /a client's, not a box's/u);
});

test('a password matches however its characters are composed, and with the work its hash says', async () => {
  const passwords = new Passwords();
  const kept = await passwords.hash('caf\u00e9 au lait');
  assert.equal(await passwords.matches('cafe\u0301 au lait', kept), true);
  assert.equal(await passwords.matches('cafe au lait', kept), false);
  const salt = Buffer.from('salt');
  const less = scryptSync('older', salt, 32, {N: 1024, r: 8, p: 1});
  const encoded = [salt, less].map(bytes => bytes.toString('base64url'));
  const older = ['scrypt', 1024, 8, 1, ...encoded].join('$');
  assert.equal(await passwords.matches('older', older), true);
});
