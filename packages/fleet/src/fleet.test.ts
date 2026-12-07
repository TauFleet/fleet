import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {Code, ConnectError} from '@connectrpc/connect';
import {listen, refuse} from '@sleepymug/fleet-protocol/net';
import {FleetUnreachable} from './errors.ts';
import {Fleet} from './fleet.ts';

test("a client says the token given with the address it is given alone, a gateway's refusal reaches it as the gateway's, and no gateway answering is FleetUnreachable", async t => {
  const dir = await mkdtemp(join(tmpdir(), 'fleet-connect-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  const said: Array<string | undefined> = [];
  const address = join(dir, 'fleet.sock');
  const listener = await listen(address, {
    request: (req, res) => {
      said.push(req.headers.authorization);
      refuse(
        req,
        res,
        new ConnectError('fleet: not yours', Code.PermissionDenied),
      );
    },
  });
  t.after(() => listener.close());
  const ambient = process.env.FLEET_TOKEN;
  process.env.FLEET_TOKEN = 'fleet_ambient';
  t.after(() => {
    if (ambient === undefined) {
      delete process.env.FLEET_TOKEN;
    } else {
      process.env.FLEET_TOKEN = ambient;
    }
  });
  const refused = (error: unknown): boolean =>
    error instanceof ConnectError &&
    error.code === Code.PermissionDenied &&
    error.rawMessage === 'fleet: not yours';
  await assert.rejects(Fleet.connect({address}), refused);
  await assert.rejects(Fleet.connect({address, token: 'fleet_mine'}), refused);
  assert.deepEqual(said, [undefined, 'Bearer fleet_mine']);
  await assert.rejects(
    Fleet.connect({address: join(dir, 'none.sock')}),
    FleetUnreachable,
  );
});
