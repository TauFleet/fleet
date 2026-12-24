import assert from 'node:assert/strict';
import {test} from 'node:test';
import {ArchiveError, readTar, writeTar} from './tar.ts';
import {bytesEntry} from './tree.ts';

/** The names in the archive `bytes`. */
async function namesIn(bytes: Buffer): Promise<string[]> {
  async function* whole() {
    yield bytes;
  }
  const names: string[] = [];
  for await (const {name} of readTar(whole())) {
    names.push(name);
  }
  return names;
}

/**
 * The archive of an empty file whose name is too long for all but a pax header,
 * that header's records `records` in place of its own.
 */
async function paxed(records: string): Promise<Buffer> {
  const chunks: Uint8Array[] = [];
  for await (const chunk of writeTar([bytesEntry('n'.repeat(300), '')])) {
    chunks.push(chunk);
  }
  const bytes = Buffer.concat(chunks);
  bytes.write(records.length.toString(8).padStart(11, '0'), 124);
  bytes.write(' '.repeat(8), 148);
  const sum = bytes.subarray(0, 512).reduce((all, byte) => all + byte, 0);
  bytes.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148);
  bytes.fill(0, 512, 1024);
  bytes.write(records, 512);
  return bytes;
}

test('a pax header is refused whose lengths or size are not whole numbers in decimal, or past what a number holds exactly', async () => {
  assert.deepEqual(await namesIn(await paxed('17 path=abcdefgh\n')), [
    'abcdefgh',
  ]);
  for (const [records, problem] of [
    ['0x13 path=abcdefgh\n', /a pax extended header is malformed/u],
    [
      '25 size=9007199254740993\n',
      /its pax size is not a number, or is too large/u,
    ],
  ] as const) {
    const bytes = await paxed(records);
    await assert.rejects(namesIn(bytes), (error: Error) => {
      assert.ok(error instanceof ArchiveError);
      assert.match(error.message, problem);
      return true;
    });
  }
});
