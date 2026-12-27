import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import {connect, createServer, type Socket} from 'node:net';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {test} from 'node:test';
import {promisify} from 'node:util';
import {create} from '@bufbuild/protobuf';
import {Code, ConnectError} from '@connectrpc/connect';
import {
  SpawnRequestSchema,
  TerminalRequestSchema,
  WriteFileRequestSchema,
  FileType,
} from '@sleepymug/fleet-protocol/box';
import {BoxState} from '@sleepymug/fleet-protocol/gateway';
import {Fleet, type FleetBox, Reason, reasonOf} from '@sleepymug/fleet';
import {writeTar, bytesEntry} from '@sleepymug/fleet-protocol/pack';
import {FileUsers} from './auth/file.ts';
import {TestGateway} from './testing.ts';
import {echoRoutes, echoSchema, serving, until} from './test.util.ts';

test("a box holding a service's call has its client, which a program below /fleet imports, and the service is told the box, or, outside a box, the client", async t => {
  const {dir, client, driver, paths, token} = await serving(t);
  const {schema, Echo} = await echoSchema(dir);
  await client.serve({
    name: 'echo',
    description: 'Says back what it is told.',
    schema,
    services: [Echo],
    routes: echoRoutes(Echo),
  });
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
  const {schema, Echo} = await echoSchema(dir);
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
  const definition = {
    name: 'echo',
    description: 'Says back.',
    schema,
    services: [Echo],
    routes: echoRoutes(Echo),
    package: pkg,
  };
  await client.serve({
    ...definition,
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
  const {schema, Echo} = await echoSchema(dir);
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
    name: 'echo',
    description: 'Says back.',
    schema,
    services: [Echo],
    routes: echoRoutes(Echo),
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
  const {dir, client} = await serving(t);
  const {schema, Echo} = await echoSchema(dir);
  await client.serve({
    name: 'echo',
    description: 'Says back.',
    schema,
    services: [Echo],
    routes: echoRoutes(Echo),
  });
  const echo = client.client('echo', Echo) as unknown as {
    say(req: {text: string}): Promise<{text: string; from: string}>;
  };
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

test("a box's API: files written and read, folders listed, trees put and got, programs spawned with their input, and which", async t => {
  const {dir, client, driver} = await serving(t);
  const box = await client.create({});
  await box.start();
  const root = driver.root(box.id);
  const file = join(root, 'work', 'notes.txt');
  async function* write() {
    yield create(WriteFileRequestSchema, {
      request: {case: 'start', value: {path: file, parents: true}},
    });
    yield create(WriteFileRequestSchema, {
      request: {case: 'chunk', value: Buffer.from('one\n')},
    });
    yield create(WriteFileRequestSchema, {
      request: {case: 'chunk', value: Buffer.from('two\n')},
    });
  }
  assert.equal((await box.api.writeFile(write())).size, 8n);
  const read: Buffer[] = [];
  for await (const {chunk} of box.api.readFile({path: file, offset: 4n})) {
    read.push(Buffer.from(chunk));
  }
  assert.equal(Buffer.concat(read).toString(), 'two\n');
  const stat = await box.api.stat({path: file});
  assert.equal(stat.info?.type, FileType.FILE);
  assert.equal(stat.info?.size, 8n);
  assert.equal(
    (await box.api.stat({path: join(root, 'nothing')})).info,
    undefined,
  );
  await box.put(
    writeTar([bytesEntry('a/b.txt', 'b'), bytesEntry('c.txt', 'c')]),
    join(root, 'tree'),
  );
  const listed = await box.api.listDir({path: join(root, 'tree')});
  assert.deepEqual(
    listed.entries.map(entry => [entry.name, entry.info?.type]),
    [
      ['a', FileType.DIRECTORY],
      ['c.txt', FileType.FILE],
    ],
  );
  await box.getPath(join(root, 'tree'), join(dir, 'got'));
  assert.equal(await readFile(join(dir, 'got', 'a', 'b.txt'), 'utf8'), 'b');
  assert.deepEqual(
    await box.api.remove({path: join(root, 'tree'), recursive: true}),
    {$typeName: 'fleet.box.v1.RemoveResponse', removed: true},
  );
  await assert.rejects(
    box.api
      .readFile({path: join(root, 'nothing')})
      [Symbol.asyncIterator]()
      .next(),
    (error: unknown) => ConnectError.from(error).code === Code.NotFound,
  );

  async function* spawn() {
    yield create(SpawnRequestSchema, {
      request: {
        case: 'start',
        value: {
          program: {
            argv: [
              'sh',
              '-c',
              'read line; echo "got $line"; echo oops >&2; exit 3',
            ],
          },
          stdin: true,
        },
      },
    });
    yield create(SpawnRequestSchema, {
      request: {case: 'stdin', value: Buffer.from('milk\n')},
    });
    yield create(SpawnRequestSchema, {
      request: {case: 'closeStdin', value: true},
    });
  }
  const seen: string[] = [];
  for await (const {response} of box.api.spawn(spawn())) {
    if (response.case === 'started') {
      seen.push('started');
    } else if (response.case === 'stdout') {
      seen.push(`out ${Buffer.from(response.value).toString().trim()}`);
    } else if (response.case === 'stderr') {
      seen.push(`err ${Buffer.from(response.value).toString().trim()}`);
    } else if (response.case === 'exit') {
      seen.push(`exit ${String(response.value.code)}`);
    }
  }
  assert.deepEqual(seen.sort(), [
    'err oops',
    'exit 3',
    'out got milk',
    'started',
  ]);
  assert.notEqual((await box.api.which({command: 'sh'})).path, '');
  assert.equal((await box.api.which({command: 'no-such-program'})).path, '');
});

test("what a box's API streams back comes uncompressed, so that a file's bytes are not gzipped on their way out", async t => {
  const {client, driver} = await serving(t);
  const box = await client.create({});
  await box.start();
  const file = join(driver.root(box.id), 'random');
  const bytes = randomBytes(256 * 1024);
  async function* write() {
    yield create(WriteFileRequestSchema, {
      request: {case: 'start', value: {path: file}},
    });
    yield create(WriteFileRequestSchema, {
      request: {case: 'chunk', value: bytes},
    });
  }
  await box.api.writeFile(write());
  let encoding: string | null = null;
  const read: Buffer[] = [];
  for await (const {chunk} of box.api.readFile(
    {path: file},
    {
      onHeader: headers => {
        encoding = headers.get('connect-content-encoding');
      },
    },
  )) {
    read.push(Buffer.from(chunk));
  }
  assert.deepEqual(Buffer.concat(read), bytes);
  assert.equal(encoding, null);
});

test("a box's files have versions a write can wait on, are replaced whole, keep their bits, resolve through symlinks, and are watched", async t => {
  const {client, driver} = await serving(t);
  const box = await client.create({});
  await box.start();
  const root = driver.root(box.id);
  const file = join(root, 'work', 'notes.txt');
  const write = (content: string, start: Record<string, unknown>) =>
    (async function* () {
      yield create(WriteFileRequestSchema, {
        request: {case: 'start', value: {path: file, parents: true, ...start}},
      });
      yield create(WriteFileRequestSchema, {
        request: {case: 'chunk', value: Buffer.from(content)},
      });
    })();
  const first = await box.api.writeFile(
    write('one', {exclusive: true, mode: 0o640}),
  );
  assert.equal(first.version, (await box.api.stat({path: file})).info?.version);
  await assert.rejects(
    box.api.writeFile(write('again', {exclusive: true})),
    (error: unknown) => ConnectError.from(error).code === Code.AlreadyExists,
  );
  const second = await box.api.writeFile(
    write('two', {ifVersion: first.version}),
  );
  assert.notEqual(second.version, first.version);
  assert.equal((await box.api.stat({path: file})).info?.mode, 0o640);
  await assert.rejects(
    box.api.writeFile(write('stale', {ifVersion: first.version})),
    (error: unknown) => ConnectError.from(error).code === Code.Aborted,
  );
  assert.equal(await readFile(file, 'utf8'), 'two');

  // Through a symlink, the file it leads to is written, and the link stays.
  await box.exec(['ln', '-s', file, join(root, 'link')]);
  await box.api.writeFile(
    (async function* () {
      yield create(WriteFileRequestSchema, {
        request: {case: 'start', value: {path: join(root, 'link')}},
      });
      yield create(WriteFileRequestSchema, {
        request: {case: 'chunk', value: Buffer.from('three')},
      });
    })(),
  );
  assert.equal(await readFile(file, 'utf8'), 'three');
  assert.equal(
    (await box.api.stat({path: join(root, 'link')})).info?.type,
    FileType.SYMLINK,
  );
  const real = await realpath(file);
  assert.equal((await box.api.resolve({path: join(root, 'link')})).path, real);
  await box.exec(['ln', '-s', dirname(file), join(root, 'folder')]);
  assert.equal(
    (await box.api.resolve({path: `${root}/folder/missing/deeper`})).path,
    join(dirname(real), 'missing', 'deeper'),
  );

  const controller = new AbortController();
  const events: string[] = [];
  const watching = (async () => {
    for await (const {event} of box.api.watch(
      {path: file},
      {signal: controller.signal},
    )) {
      events.push(event.case ?? '');
      if (event.case === 'ready') await box.api.writeFile(write('four', {}));
      if (event.case === 'changed') controller.abort();
    }
  })();
  await assert.rejects(
    watching,
    (error: unknown) => ConnectError.from(error).code === Code.Canceled,
  );
  assert.deepEqual(events, ['ready', 'changed']);
});

test('a spawned program is ended, its group with it, when its call is cancelled', async t => {
  const {client} = await serving(t);
  const box = await client.create({});
  await box.start();
  const controller = new AbortController();
  async function* spawn() {
    yield create(SpawnRequestSchema, {
      request: {
        case: 'start',
        value: {
          program: {argv: ['sh', '-c', 'sleep 30 & echo $!; wait']},
          graceMs: 200,
        },
      },
    });
    await new Promise(() => {});
  }
  let child = 0;
  await assert.rejects(
    (async () => {
      for await (const {response} of box.api.spawn(spawn(), {
        signal: controller.signal,
      })) {
        if (response.case === 'stdout') {
          child = Number(Buffer.from(response.value).toString().trim());
          controller.abort();
        }
      }
    })(),
  );
  assert.ok(child > 0);
  await until(
    () => {
      try {
        process.kill(child, 0);
        return false;
      } catch {
        return true;
      }
    },
    5000,
    'the spawned group to end',
  );
});

test("a terminal runs a program, with its box's token, takes what is typed, and says how it ended", async t => {
  const {client} = await serving(t);
  const box = await client.create({});
  await box.start();
  const typed = Promise.withResolvers<void>();
  async function* terminal() {
    yield create(TerminalRequestSchema, {
      request: {
        case: 'start',
        value: {program: {argv: ['sh']}, size: {cols: 80, rows: 24}},
      },
    });
    await typed.promise;
    yield create(TerminalRequestSchema, {
      request: {
        case: 'input',
        value: Buffer.from('echo hel""lo ${FLEET_BOX_TOKEN:+token}; exit 4\n'),
      },
    });
  }
  let output = '';
  let exit: number | undefined;
  for await (const {response} of box.api.terminal(terminal())) {
    if (response.case === 'started') typed.resolve();
    if (response.case === 'output') {
      output += Buffer.from(response.value).toString();
    }
    if (response.case === 'exit') exit = response.value.code;
  }
  assert.match(output, /hello token/u);
  assert.equal(exit, 4);
});

test('a box runs from its start until it is stopped, and its watch follows it', async t => {
  const {client} = await serving(t);
  const box = await client.create({});
  const states: Array<BoxState | 'removed'> = [];
  const stop = box.watch(state => {
    states.push(state);
  });
  await box.start();
  assert.equal((await box.info()).state, BoxState.STARTED);
  await new Promise(resolve => setTimeout(resolve, 300));
  assert.equal(
    (await box.info()).state,
    BoxState.STARTED,
    'nothing stops it but a stop',
  );
  await box.stop();
  assert.equal((await box.info()).state, BoxState.STOPPED);
  await box.remove();
  await until(
    () => states.at(-1) === 'removed',
    5000,
    'the watch to see the removal',
  );
  stop();
  assert.deepEqual(states, [
    BoxState.STOPPED,
    BoxState.STARTING,
    BoxState.STARTED,
    BoxState.STOPPING,
    BoxState.STOPPED,
    'removed',
  ]);
});

test("a box's watch follows it on once its connection is lost, or the gateway restarted", async t => {
  const server = await serving(t);
  const {dir, client, paths, token} = server;
  const box = await client.create({});
  await box.start();
  // What the watch's client connects through, whose connections are cut.
  const connections = new Set<Socket>();
  const through = createServer(connection => {
    connections.add(connection);
    const gateway = connect(paths.socket);
    const cut = () => {
      connection.destroy();
      gateway.destroy();
    };
    for (const socket of [connection, gateway]) {
      socket.on('error', cut);
      socket.on('close', cut);
    }
    connection.pipe(gateway).pipe(connection);
  });
  const address = join(dir, 'through.sock');
  await new Promise<void>(resolve => through.listen(address, resolve));
  const watching = await Fleet.connect({address, token});
  t.after(async () => {
    await watching.close();
    through.close();
  });
  const states: Array<BoxState | 'removed'> = [];
  const stop = watching.box(box.id).watch(state => {
    states.push(state);
  });
  t.after(async () => {
    stop();
  });
  const told = (count: number, what: string) =>
    until(() => states.length >= count, 10_000, `the watch to say ${what}`);
  await told(1, 'the box is started');
  for (const connection of connections) {
    connection.destroy();
  }
  await told(2, 'so again on another connection');
  await server.restart();
  await told(3, 'so again of the gateway restarted');
  await box.stop();
  await until(
    () => states.at(-1) === BoxState.STOPPED,
    10_000,
    'the watch to see the stop',
  );
  assert.ok(!states.includes('removed'), states.join(', '));
});

test("a call of a box's API needs the box started, which the call does not do", async t => {
  const {client} = await serving(t);
  const box = await client.create({});
  await assert.rejects(
    box.api.which({command: 'sh'}),
    (error: unknown) => reasonOf(error) === Reason.NOT_STARTED,
  );
  assert.equal((await box.info()).state, BoxState.STOPPED);
  await box.start();
  assert.notEqual((await box.api.which({command: 'sh'})).path, '');
});

test("a service gone fails its calls, and the box's client calls it again once it is back; a name served by another is refused", async t => {
  const {dir, client, driver} = await serving(t);
  const {schema, Echo} = await echoSchema(dir);
  const definition = {
    name: 'echo',
    description: 'Says back.',
    schema,
    services: [Echo],
    routes: echoRoutes(Echo),
  };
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

test("the gateway restarted, a running box's helper dials it again, and a service's server opens its tunnel again", async t => {
  const server = await serving(t);
  const {dir, client} = server;
  const {schema, Echo} = await echoSchema(dir);
  await client.serve({
    name: 'echo',
    description: 'Says back.',
    schema,
    services: [Echo],
    routes: echoRoutes(Echo),
  });
  const box = await client.create();
  await box.start();
  await server.restart();
  await until(
    () =>
      client.serviceList().then(
        list => list.some(({name}) => name === 'echo'),
        () => false,
      ),
    10_000,
    'the service to register again',
  );
  await until(
    async () =>
      (await box.info().catch(() => undefined))?.state === BoxState.STARTED,
    10_000,
    'the box to be taken as started',
  );
  assert.notEqual((await box.api.which({command: 'sh'})).path, '');
});

test('a box is given its tree once, as its record keeps, and again once its record does not', async t => {
  const server = await serving(t);
  const {dir, client, driver, paths} = server;
  const {schema, Echo} = await echoSchema(dir);
  await client.serve({
    name: 'echo',
    description: 'Says back.',
    schema,
    services: [Echo],
    routes: echoRoutes(Echo),
  });
  const box = await client.create({revoke: ['tau:call']});
  await box.start();
  const recordFile = join(paths.boxes, `${box.id}.json`);
  const record = JSON.parse(await readFile(recordFile, 'utf8')) as {
    tree?: string;
  };
  const tree = record.tree;
  assert.match(tree ?? '', /^[0-9a-f]{64}$/u);
  const readme = join(driver.root(box.id), 'fleet', 'README.md');
  assert.deepEqual((await readdir(dirname(readme))).sort(), [
    'README.md',
    'node_modules',
    'programs',
  ]);
  await writeFile(readme, 'changed');
  await box.stop();
  await box.start();
  await server.restart();
  await until(
    async () =>
      (await box.info().catch(() => undefined))?.state === BoxState.STARTED,
    10_000,
    'the box to be taken as started',
  );
  assert.equal(
    await readFile(readme, 'utf8'),
    'changed',
    'a box that holds its tree is not given it again',
  );
  delete record.tree;
  await writeFile(recordFile, JSON.stringify(record));
  await server.restart();
  await until(
    async () => (await readFile(readme, 'utf8')) !== 'changed',
    10_000,
    'the box to be given its tree again',
  );
  await until(
    async () =>
      (await box.info().catch(() => undefined))?.state === BoxState.STARTED,
    10_000,
    'the box to be taken as started',
  );
  assert.match(await readFile(readme, 'utf8'), /## echo/u);
  assert.equal(
    (JSON.parse(await readFile(recordFile, 'utf8')) as {tree?: string}).tree,
    tree,
  );
});

test('a box is recorded before its container is made: a record not written, or a container not made, leaves nothing, and a record without one is a box gone, which is removed', async t => {
  const server = await serving(t);
  const {dir, client, driver, paths} = server;
  await writeFile(paths.boxes, 'in the way');
  await assert.rejects(client.create({}));
  assert.deepEqual(
    await readdir(join(dir, 'boxes')).catch(() => []),
    [],
    'no container is made for a box not recorded',
  );
  await rm(paths.boxes);

  const create = driver.create.bind(driver);
  driver.create = async () => {
    throw new Error('no container');
  };
  await assert.rejects(client.create({}));
  driver.create = create;
  assert.deepEqual(await client.list(), []);
  assert.deepEqual(await readdir(paths.boxes).catch(() => []), []);

  // As if the gateway died once the record was written, before the container
  // was made.
  const box = await client.create({});
  await driver.lose(box.id);
  await server.restart();
  await assert.rejects(
    box.start(),
    (error: unknown) => reasonOf(error) === Reason.BOX_GONE,
  );
  assert.equal((await box.info()).state, BoxState.GONE);
  await box.remove();
  assert.deepEqual(await client.list(), []);
});

test('an image the backend lists is admitted by a name once it passes the check, and a box made with the name runs it on', async t => {
  const {client, gateway, driver, paths} = await serving(t);
  const report = await client.images.check({image: 'tools'});
  assert.equal(report.compatible, true);
  assert.deepEqual(
    report.requirements.map(({name, met}) => `${name} ${String(met)}`),
    [
      'platform true',
      'sh true',
      'kill true',
      'bash true',
      'tar true',
      'node true',
      'helper true',
    ],
  );
  const admitted = await client.images.admit({
    name: 'tools',
    image: 'tools',
    description: 'More tools.',
  });
  assert.equal(admitted.ref, 'tools');
  assert.equal(admitted.id, report.id);
  assert.equal(admitted.nodeVersion, process.version);
  await gateway.images.defaultImage();
  assert.deepEqual(
    (await client.imageList()).map(image => image.name),
    ['default', 'tools'],
  );
  const box = await client.create({image: 'tools'});
  assert.equal((await box.info()).image, 'tools');
  const plain = await client.create({});
  assert.equal((await plain.info()).image, 'default');
  await client.images.remove({name: 'tools'});
  assert.deepEqual(
    (await client.imageList()).map(image => image.name),
    ['default'],
  );
  await box.start();
  assert.equal((await box.info()).image, 'tools');
  // Its README says what it runs, as admitted when it was made.
  const readme = await readFile(
    join(driver.root(box.id), 'fleet', 'README.md'),
    'utf8',
  );
  assert.match(
    readme,
    /^# This box\n\nIt runs the image `tools`, `tools`: More tools\.\nIts programs run as root, with Node\.js v[\d.]+ at \/\S+, and `\/bin\/sh`, `kill`, `bash` and `tar` on the PATH\.\n/u,
  );
  // A box from another image, with the same services, has a tree of its own.
  await plain.start();
  const treeOf = async (id: string): Promise<string | undefined> =>
    (
      JSON.parse(await readFile(join(paths.boxes, `${id}.json`), 'utf8')) as {
        tree?: string;
      }
    ).tree;
  assert.notEqual(await treeOf(box.id), await treeOf(plain.id));
});

test('a gateway started later has the images admitted and the specs staged', async t => {
  const server = await serving(t);
  const {dir, client} = server;
  await client.images.admit({
    name: 'tools',
    image: 'tools',
    description: 'More tools.',
  });
  const {schema, Echo} = await echoSchema(dir);
  const echo = {
    name: 'echo',
    description: 'Says back.',
    schema,
    services: [Echo],
    routes: echoRoutes(Echo),
    env: {ECHO: 'loud'},
  };
  await client.serve({...echo, name: 'echo-public', public: true});
  await client.serve(echo);
  const listed = await client.serviceList();
  const digests = listed
    .filter(({name}) => name.startsWith('echo'))
    .map(({spec}) => spec);
  const specsOf = () =>
    Promise.all(digests.map(digest => server.gateway.specs.get(digest)));
  const images = await server.gateway.images.list();
  const specs = await specsOf();
  assert.deepEqual(
    specs.map(spec => [spec?.name, spec?.public, spec?.env]),
    [
      ['echo', false, {ECHO: 'loud'}],
      ['echo-public', true, {ECHO: 'loud'}],
    ],
  );
  await server.restart();
  assert.deepEqual(await server.gateway.images.list(), images);
  assert.deepEqual(await specsOf(), specs);
});

test('a gateway closed as it opened finishes admitting its image first', async () => {
  const logs: string[] = [];
  const gateway = await TestGateway.open({
    log: message => {
      logs.push(message);
    },
  });
  await gateway.close();
  assert.match(logs.join('\n'), /^admitted local as the image default, /mu);
});

test('users reach the gateway over TCP by their tokens, and on its socket: each makes and drives boxes of its own', async t => {
  const {gateway, alice} = await withUsers(t);
  const admins = await gateway.fleet.create({labels: {who: 'admin'}});
  const alices = await alice.create({labels: {who: 'alice'}});
  assert.equal((await alices.info()).owner, 'alice');
  assert.equal((await admins.info()).owner, 'admin');
  assert.deepEqual(
    (await alice.list()).map(box => box.id),
    [alices.id],
  );
  await alices.start();
  assert.equal(await alices.output(['sh', '-c', 'echo hi']), 'hi\n');
});

test("each user serves private services of its own, which its boxes reach by name; a public one, served by a holder of fleet:services.public, reaches every box; each is told the box and its owner, or the client's user", async t => {
  const {gateway, alice, bob, carol} = await withUsers(t);
  const {schema, Echo} = await echoSchema(gateway.dir);
  const echo = (server: string, name = 'echo', isPublic = false) => ({
    name,
    description: 'Says back.',
    schema,
    services: [Echo],
    routes: echoRoutes(Echo, server),
    public: isPublic,
  });
  // Two users' own echo, by one name; and a public one, the admin's.
  await alice.serve(echo('alice'));
  await carol.serve(echo('carol'));
  await bob.serve(echo('bob', 'shout', true));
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
  const call = (fleet: Fleet, name: string) =>
    fleet.client(name, Echo) as unknown as {
      say(req: {text: string}): Promise<{text: string; from: string}>;
    };
  const own = await call(alice, 'echo').say({text: 'hi'});
  assert.deepEqual([own.text, own.from], ['alice: hi', 'client of alice']);
  const shouted = await call(carol, 'shout').say({text: 'hi'});
  assert.deepEqual(
    [shouted.text, shouted.from],
    ['bob: hi', 'client of carol'],
  );

  // A box's calls of a service go where its user's names resolve now:
  // alice's own shout, served since, is her box's too.
  await alice.serve(echo('alice', 'shout'));
  assert.deepEqual(await say(alices), [
    'alice: hi',
    `${alices.id} of alice`,
    'alice: hi',
    `${alices.id} of alice`,
  ]);
});

/**
 * A gateway served on the loopback too, with users: alice and carol users,
 * bob the admin, each a client of it over TCP.
 */
async function withUsers(t: {
  after: (fn: () => Promise<void>) => void;
}): Promise<{gateway: TestGateway; alice: Fleet; bob: Fleet; carol: Fleet}> {
  const gateway = await TestGateway.open({tcp: true});
  t.after(() => gateway.close());
  const address = gateway.tcp ?? '';
  assert.match(address, /^http:\/\/127\.0\.0\.1:\d+$/u);
  return {
    gateway,
    alice: await gateway.client('alice', {address}),
    bob: await gateway.client('bob', {admin: true, address}),
    carol: await gateway.client('carol', {address}),
  };
}

test("the file's users are known by their tokens, each token by its hash alone, a token removed is known no more, a user removed keeps its id, and changes made side by side are all kept", async t => {
  const dir = await mkdtemp(join(tmpdir(), 'fleet-users-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  const users = new FileUsers(join(dir, 'users.json'));
  await users.setUser('alice');
  const laptop = await users.createToken('alice', 'laptop');
  const phone = await users.createToken('alice', 'phone');
  assert.deepEqual(await users.authenticate(laptop), {id: 'alice'});
  await users.setUser('alice', true);
  assert.equal(await users.admin(), 'alice');
  const file = await readFile(join(dir, 'users.json'), 'utf8');
  assert.equal(file.includes(laptop), false);
  const listed = async (): Promise<Array<[string, string[] | 'removed']>> =>
    (await users.list()).map(entry => [
      entry.id,
      'removed' in entry
        ? 'removed'
        : entry.tokens.map(token => token.name).sort(),
    ]);
  assert.deepEqual(await listed(), [['alice', ['laptop', 'phone']]]);
  await users.removeToken('alice', 'laptop');
  assert.equal(await users.authenticate(laptop), undefined);
  assert.equal((await users.authenticate(phone))?.id, 'alice');
  await users.setUser('bob');
  await users.removeUser('bob');
  await Promise.all(
    ['a', 'b', 'c', 'd'].map(name =>
      new FileUsers(join(dir, 'users.json')).createToken('alice', name),
    ),
  );
  assert.deepEqual(await listed(), [
    ['alice', ['a', 'b', 'c', 'd', 'phone']],
    ['bob', 'removed'],
  ]);
});
