import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {test} from 'node:test';
import {promisify} from 'node:util';
import {BoxState} from '@sleepymug/fleet-protocol/gateway';
import type {FleetBox} from '@sleepymug/fleet';
import {
  echoClient,
  echoService,
  serving,
  until,
  withUsers,
} from '../test.util.ts';

test("a box holding a service's call has its client, which a program below /fleet imports, and the service is told the box, or, outside a box, the client", async t => {
  const {client, driver, paths, token} = await serving(t);
  await client.serve(await echoService());
  const box = await client.create({labels: {who: 'test'}});
  const made = await box.info();
  assert.deepEqual(made.services, ['echo', 'tau']);
  assert.equal(made.state, BoxState.STOPPED);
  await box.start();
  const root = driver.root(box.id);
  // The helper made the folder for the box's programs.
  await writeFile(
    join(root, 'fleet', 'programs', 'say.mjs'),
    [
      "import { echo } from '@fleet/echo'",
      "const said = await echo.say({ text: 'hello' })",
      'const repeated = []',
      "for await (const each of echo.repeat({ text: 'again', times: 2 })) repeated.push(each.text)",
      'console.log(JSON.stringify({ text: said.text, from: said.from, labels: said.labels, repeated }))',
    ].join('\n'),
  );
  const out = await box.output([
    process.execPath,
    join(root, 'fleet', 'programs', 'say.mjs'),
  ]);
  assert.deepEqual(JSON.parse(out), {
    text: 'hello',
    from: `${box.id} of admin`,
    labels: {who: 'test'},
    repeated: ['again 1', 'again 2'],
  });
  const readme = await readFile(join(root, 'fleet', 'README.md'), 'utf8');
  assert.match(readme, /## echo/u);
  assert.match(
    readme,
    /`echo.say\(request\)`, answers a `SayResponse`: Say `text` back, with who said it\./u,
  );
  assert.match(
    await readFile(
      join(root, 'fleet', 'node_modules', '@fleet', 'echo', 'index.d.ts'),
      'utf8',
    ),
    /Says back what it is told, and who told it\./u,
  );
  assert.equal((await box.info()).state, BoxState.STARTED);

  // Run outside the box, the same client reaches the service as a client of
  // the gateway, at its address, saying a user's token.
  const {stdout} = await promisify(execFile)(
    process.execPath,
    [join(root, 'fleet', 'programs', 'say.mjs')],
    {
      env: {
        ...process.env,
        FLEET_ADDRESS: paths.socket,
        FLEET_TOKEN: token,
      },
    },
  );
  assert.equal(JSON.parse(stdout).from, 'client of admin');
});

test("a service's package's commands are on a box's PATH, and the README and the service list say what each does, as its spec says", async t => {
  const {dir, client, driver} = await serving(t);
  const pkg = join(dir, 'echo-package');
  await mkdir(pkg, {recursive: true});
  await writeFile(
    join(pkg, 'package.json'),
    JSON.stringify({
      name: 'echo-package',
      version: '1.0.0',
      bin: {say: 'say.js', quiet: 'quiet.js'},
      files: [],
    }),
  );
  await writeFile(
    join(pkg, 'say.js'),
    '#!/usr/bin/env node\nconsole.log(process.argv.slice(2).join(" "))\n',
  );
  await writeFile(join(pkg, 'quiet.js'), '#!/usr/bin/env node\n');
  await client.serve({
    ...(await echoService()),
    package: pkg,
    commands: {say: 'Says its arguments back.'},
  });
  assert.deepEqual(
    (await client.serviceList())
      .filter(({name}) => name === 'echo')
      .map(({commands}) =>
        commands.map(({name, description}) => ({name, description})),
      ),
    [
      [
        {name: 'quiet', description: ''},
        {name: 'say', description: 'Says its arguments back.'},
      ],
    ],
  );
  const box = await client.create({revoke: ['tau:call']});
  await box.start();
  assert.equal(await box.output(['say', 'hi', 'there']), 'hi there\n');
  const readme = await readFile(
    join(driver.root(box.id), 'fleet', 'README.md'),
    'utf8',
  );
  assert.match(
    readme,
    /\n\nIts commands, on the PATH:\n\n- `quiet`\n- `say`: Says its arguments back\.\n$/u,
  );
});

test("a service whose package is its client has it in a box's node_modules by the package's name, which a program below /fleet imports, as the README says", async t => {
  const {dir, client, driver} = await serving(t);
  const pkg = join(dir, 'echo-client');
  await mkdir(pkg, {recursive: true});
  await writeFile(
    join(pkg, 'package.json'),
    JSON.stringify({
      name: '@acme/echo',
      version: '1.0.0',
      type: 'module',
      exports: './index.js',
      files: ['index.js'],
    }),
  );
  await writeFile(
    join(pkg, 'index.js'),
    'export const hello = who => `hello ${who}`\n',
  );
  await client.serve({
    ...(await echoService()),
    package: pkg,
    client: '`hello(who)` greets `who`.',
  });
  const box = await client.create({revoke: ['tau:call']});
  await box.start();
  const root = driver.root(box.id);
  await writeFile(
    join(root, 'fleet', 'programs', 'hello.mjs'),
    "import { hello } from '@acme/echo'\nconsole.log(hello('there'))\n",
  );
  assert.equal(
    await box.output([
      process.execPath,
      join(root, 'fleet', 'programs', 'hello.mjs'),
    ]),
    'hello there\n',
  );
  const readme = await readFile(join(root, 'fleet', 'README.md'), 'utf8');
  assert.match(
    readme,
    /\n## echo\n\nSays back\.\n\nIts client is its package, `@acme\/echo`, typed beside its code: `hello\(who\)` greets `who`\.\n$/u,
  );
});

test("a client calls a service through the gateway as a client; a box, holding its call as every box does, as itself, of its owner's", async t => {
  const {client} = await serving(t);
  const service = await echoService();
  await client.serve(service);
  const echo = echoClient(client, service);
  assert.equal((await echo.say({text: 'hi'})).from, 'client of admin');

  const bare = await client.create({});
  const program = [
    "import { request } from 'node:http'",
    "const call = request({ socketPath: process.env.FLEET_ADDRESS, path: '/services/echo/echo.v1.Echo/Say', method: 'POST', headers: { 'content-type': 'application/json' } }, (res) => {",
    "  let body = ''; res.on('data', (c) => { body += c }); res.on('end', () => { console.log(JSON.stringify({ status: res.statusCode, body: JSON.parse(body) })) })",
    '})',
    "call.end(JSON.stringify({ text: 'hi' }))",
  ].join('\n');
  await bare.start();
  const called = JSON.parse(
    await bare.output([
      process.execPath,
      '--input-type=module',
      '--eval',
      program,
    ]),
  );
  assert.equal(called.status, 200);
  assert.equal(called.body.from, `${bare.id} of admin`);
});

test("a service gone fails its calls, and the box's client calls it again once it is back; a name served by another is refused", async t => {
  const {client, driver} = await serving(t);
  const definition = await echoService();
  const first = await client.serve(definition);
  await assert.rejects(client.serve(definition), (error: unknown) =>
    /another server serves echo/u.test(String(error)),
  );
  const box = await client.create();
  const program = join(driver.root(box.id), 'fleet', 'programs', 'say.mjs');
  await box.start();
  await mkdir(join(driver.root(box.id), 'fleet', 'programs'), {
    recursive: true,
  });
  await writeFile(
    program,
    "import { echo } from '@fleet/echo'\ntry { console.log((await echo.say({ text: 'x' })).from) } catch (error) { console.log(error.code === 'not_found' ? 'not found' : String(error)) }\n",
  );
  assert.equal(
    (await box.output([process.execPath, program])).trim(),
    `${box.id} of admin`,
  );
  first.close();
  await until(
    () =>
      client
        .serviceList()
        .then(list =>
          list.every(({name}) => name === 'fleet' || name === 'tau'),
        ),
    5000,
    'the service to be gone',
  );
  assert.equal(
    (await box.output([process.execPath, program])).trim(),
    'not found',
  );
  await client.serve(definition);
  assert.equal(
    (await box.output([process.execPath, program])).trim(),
    `${box.id} of admin`,
  );
});

test("each user serves private services of its own, which its boxes reach by name; a public one, served by a holder of fleet:services.public, reaches every box; each is told the box and its owner, or the client's user", async t => {
  const {gateway, alice, bob, carol} = await withUsers(t);
  const echo = async (server: string, name = 'echo', isPublic = false) => ({
    ...(await echoService(server)),
    name,
    public: isPublic,
  });
  // Two users' own echo, by one name; and a public one, the admin's.
  await alice.serve(await echo('alice'));
  await carol.serve(await echo('carol'));
  await bob.serve(await echo('bob', 'shout', true));
  assert.deepEqual(
    (await alice.serviceList()).map(service => [service.name, service.public]),
    [
      ['echo', false],
      ['fleet', true],
      ['shout', true],
      ['tau', true],
    ],
  );

  const say = async (box: FleetBox): Promise<unknown> => {
    await box.start();
    const program = join(
      gateway.driver.root(box.id),
      'fleet',
      'programs',
      'say.mjs',
    );
    await writeFile(
      program,
      [
        "import { echo } from '@fleet/echo'",
        "import { echo as shout } from '@fleet/shout'",
        "const a = await echo.say({ text: 'hi' })",
        "const b = await shout.say({ text: 'hi' })",
        'console.log(JSON.stringify([a.text, a.from, b.text, b.from]))',
      ].join('\n'),
    );
    return JSON.parse(await box.output([process.execPath, program]));
  };
  const alices = await alice.create();
  const carols = await carol.create();
  assert.deepEqual(await say(alices), [
    'alice: hi',
    `${alices.id} of alice`,
    'bob: hi',
    `${alices.id} of alice`,
  ]);
  assert.deepEqual(await say(carols), [
    'carol: hi',
    `${carols.id} of carol`,
    'bob: hi',
    `${carols.id} of carol`,
  ]);

  // As clients: a user's own echo, and the public one, each told the user.
  const service = await echoService();
  const own = await echoClient(alice, service).say({text: 'hi'});
  assert.deepEqual([own.text, own.from], ['alice: hi', 'client of alice']);
  const shouted = await echoClient(carol, service, 'shout').say({text: 'hi'});
  assert.deepEqual(
    [shouted.text, shouted.from],
    ['bob: hi', 'client of carol'],
  );

  // A box's calls of a service go where its user's names resolve now:
  // alice's own shout, served since, is her box's too.
  await alice.serve(await echo('alice', 'shout'));
  assert.deepEqual(await say(alices), [
    'alice: hi',
    `${alices.id} of alice`,
    'alice: hi',
    `${alices.id} of alice`,
  ]);
});

test('a service away is listed as it last was, if asked, until it is back or forgotten', async t => {
  const {client} = await serving(t);
  const listed = async (): Promise<Array<[string, boolean]>> => {
    const {services} = await client.services.list({away: true});
    const others = services.filter(({env}) => 'ECHO' in env);
    return others.map(({name, away}) => [name, away]);
  };
  const echo = {...(await echoService()), env: {ECHO: '1'}};
  const registration = await client.serve(echo);
  assert.deepEqual(await listed(), [['echo', false]]);
  registration.close();
  await until(async () => (await listed()).some(([, away]) => away));
  assert.deepEqual(await listed(), [['echo', true]]);
  const now = await client.serviceList();
  assert.ok(now.every(({name}) => name !== 'echo'));
  await client.services.forget({name: 'echo'});
  assert.deepEqual(await listed(), []);
});
