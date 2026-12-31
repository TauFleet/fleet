import assert from 'node:assert/strict';
import {execFileSync, spawn, spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {closeSync, constants, mkdtempSync, openSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';

/**
 * The write end of a pipe whose reader is gone, as `| head` leaves it once it
 * read its lines: a named pipe in `dir`, opened at both ends, its reading end
 * closed.
 */
function readerGone(dir: string): number {
  const fifo = join(dir, 'pipe');
  execFileSync('mkfifo', [fifo]);
  const reader = openSync(fifo, constants.O_RDONLY | constants.O_NONBLOCK);
  const writer = openSync(fifo, constants.O_WRONLY);
  closeSync(reader);
  return writer;
}

test('the command whose reader is gone ends at once, saying nothing, 141, as SIGPIPE ends a program', t => {
  const dir = mkdtempSync(join(tmpdir(), 'epipe-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  const writer = readerGone(dir);
  t.after(() => closeSync(writer));
  const ran = spawnSync(
    process.execPath,
    [fileURLToPath(new URL('./main.js', import.meta.url)), '--help'],
    {
      // A Node 22 warns that node:sqlite is experimental.
      env: {...process.env, NODE_NO_WARNINGS: '1'},
      stdio: ['ignore', writer, 'pipe'],
    },
  );
  assert.equal(ran.stderr.toString(), '');
  assert.equal(ran.status, 141);
});

test('an interrupted gateway exits, though pi-ai keeps a connection to a provider for its next call', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'interrupted-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  // What pi-ai keeps open, as its Codex provider keeps a WebSocket: a timer,
  // until pi-ai is told to let go.
  const keeping = `
    import {registerSessionResourceCleanup} from ${JSON.stringify(import.meta.resolve('@earendil-works/pi-ai'))};
    const kept = setInterval(() => {}, 1000);
    registerSessionResourceCleanup(() => clearInterval(kept));`;
  const gateway = spawn(
    process.execPath,
    [
      '--import',
      `data:text/javascript,${encodeURIComponent(keeping)}`,
      fileURLToPath(new URL('./main.js', import.meta.url)),
      '--driver',
      'local',
    ],
    {
      env: {
        ...process.env,
        FLEET_HOME: join(dir, 'home'),
        // This machine's own config may ask for what the local driver refuses.
        FLEET_GATEWAY_CONFIG: undefined,
        XDG_CONFIG_HOME: dir,
      },
      stdio: ['ignore', 'ignore', 'pipe'],
    },
  );
  t.after(() => gateway.kill('SIGKILL'));
  const exited = once(gateway, 'exit');
  await new Promise<void>(resolve => {
    let said = '';
    gateway.stderr.on('data', chunk => {
      said += String(chunk);
      if (said.includes('serving on')) resolve();
    });
  });
  gateway.kill('SIGINT');
  assert.deepEqual(await exited, [0, null]);
});
