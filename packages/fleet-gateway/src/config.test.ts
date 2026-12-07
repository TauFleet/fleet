import assert from 'node:assert/strict';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {homedir, tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {gatewayConfigFile, loadGatewayConfig} from './config.ts';
import {fleetHome} from './home.ts';

test("the gateway's config file says its home, port, certificate, image, driver and authenticator, its paths relative to the file; $FLEET_HOME comes first", async t => {
  const dir = await mkdtemp(join(tmpdir(), 'fleet-config-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  assert.equal(
    gatewayConfigFile({XDG_CONFIG_HOME: dir}),
    join(dir, 'fleet-gateway', 'config.yaml'),
  );
  assert.equal(
    gatewayConfigFile({FLEET_GATEWAY_CONFIG: join(dir, 'g.yaml')}),
    join(dir, 'g.yaml'),
  );
  assert.deepEqual(await loadGatewayConfig(join(dir, 'none.yaml')), {});
  const file = join(dir, 'config.yaml');
  await writeFile(
    file,
    [
      '# a gateway for the team',
      'home: state',
      'listen: https://0.0.0.0:7443',
      'tls:',
      '  cert: tls/cert.pem',
      '  key: ~/key.pem',
      'image: node:26.9.0-trixie',
      'driver: local',
      'auth: file:users.json',
    ].join('\n'),
  );
  const config = await loadGatewayConfig(file);
  assert.deepEqual(config, {
    home: join(dir, 'state'),
    listen: 'https://0.0.0.0:7443',
    tls: {cert: join(dir, 'tls', 'cert.pem'), key: join(homedir(), 'key.pem')},
    image: 'node:26.9.0-trixie',
    driver: 'local',
    auth: `file:${join(dir, 'users.json')}`,
  });
  assert.equal(fleetHome({}, config.home), join(dir, 'state'));
  assert.equal(
    fleetHome({FLEET_HOME: join(dir, 'elsewhere')}, config.home),
    join(dir, 'elsewhere'),
  );
});
