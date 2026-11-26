import assert from 'node:assert/strict';
import {test} from 'node:test';
import {TestGateway} from '@sleepymug/fleet/testing';
import {Notebooks} from './notebooks.ts';
import {notesService} from './service.ts';

const PROGRAM = [
  "import { notes } from '@fleet/notes'",
  'const [command, ...rest] = process.argv.slice(2)',
  "if (command === 'add') console.log(JSON.stringify((await notes.add({ text: rest[0], tags: rest.slice(1) })).id))",
  'else console.log(JSON.stringify((await notes.tagged({ tag: rest[0] })).notes.map(note => note.text)))',
].join('\n');

test('each box keeps notes in a notebook of its own, through the notes client, or JSON from a shell', async t => {
  const gateway = await TestGateway.open();
  t.after(() => gateway.close());
  await gateway.fleet.serve(notesService(new Notebooks()));
  const first = await gateway.box({services: ['notes']});
  const second = await gateway.box({services: ['notes']});

  assert.equal(await first.run(PROGRAM, ['add', 'buy milk', 'shop']), '1\n');
  assert.equal(await first.run(PROGRAM, ['add', 'call mum']), '2\n');
  assert.equal(await first.run(PROGRAM, ['add', 'buy bread', 'shop']), '3\n');
  assert.deepEqual(JSON.parse(await first.run(PROGRAM, ['tagged', 'shop'])), [
    'buy milk',
    'buy bread',
  ]);
  assert.deepEqual(
    JSON.parse(await second.run(PROGRAM, ['tagged', 'shop'])),
    [],
  );

  const curl = await first.box.exec([
    'curl',
    '-s',
    '--unix-socket',
    first.path('/run/fleet/box/services.sock'),
    '-H',
    'content-type: application/json',
    '-d',
    '{"tag":"shop"}',
    'http://fleet/services/notes/notes.v1.Notes/Tagged',
  ]);
  if (curl.exit?.code === 0) {
    assert.deepEqual(
      JSON.parse(Buffer.from(curl.stdout).toString()).notes.map(
        (note: {text: string}) => note.text,
      ),
      ['buy milk', 'buy bread'],
    );
  } else {
    t.diagnostic("no curl here: the shell's call is left untried");
  }
});
