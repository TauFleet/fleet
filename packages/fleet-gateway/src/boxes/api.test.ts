import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {readFile, realpath} from 'node:fs/promises';
import {dirname, join} from 'node:path';
import {test} from 'node:test';
import {create} from '@bufbuild/protobuf';
import {Code, ConnectError} from '@connectrpc/connect';
import {
  SpawnRequestSchema,
  TerminalRequestSchema,
  WriteFileRequestSchema,
  FileType,
} from '@sleepymug/fleet-protocol/box';
import {BoxState} from '@sleepymug/fleet-protocol/gateway';
import {Reason, reasonOf} from '@sleepymug/fleet';
import {writeTar, bytesEntry} from '@sleepymug/fleet-protocol/pack';
import {serving, until} from '../test.util.ts';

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
