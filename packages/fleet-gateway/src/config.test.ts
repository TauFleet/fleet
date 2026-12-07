import assert from 'node:assert/strict';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {homedir, tmpdir, userInfo} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {DEFAULT_IMAGE} from '@sleepymug/fleet-protocol/layout';
import {
  commandLineLayer,
  environmentLayer,
  gatewayConfig,
  gatewayConfigFile,
  loadGatewayConfig,
  mergeConfig,
} from './config.ts';

test("the gateway's config file says its home, port, certificate, image, driver, authenticator and owner, its paths relative to the file", async t => {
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
      'owner: ops',
    ].join('\n'),
  );
  assert.deepEqual(await loadGatewayConfig(file), {
    home: join(dir, 'state'),
    listen: {
      address: 'https://0.0.0.0:7443',
      host: '0.0.0.0',
      tls: {
        cert: join(dir, 'tls', 'cert.pem'),
        key: join(homedir(), 'key.pem'),
      },
    },
    image: 'node:26.9.0-trixie',
    driver: 'local',
    auth: {kind: 'file', path: join(dir, 'users.json')},
    owner: 'ops',
  });
});

test('the command line comes first, then $FLEET_HOME, then the file, then the defaults; a port takes its certificate from where it is said', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'fleet-config-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  const file = join(dir, 'config.yaml');
  await writeFile(
    file,
    [
      'home: state',
      'listen: https://0.0.0.0:7443',
      'tls: {cert: cert.pem, key: key.pem}',
      'image: node:26.9.0-trixie',
      'owner: ops',
    ].join('\n'),
  );
  const commandLine = commandLineLayer(
    {listen: 'http://127.0.0.1:7000', auth: 'file:team.json', driver: 'local'},
    dir,
  );
  assert.deepEqual(
    await gatewayConfig(commandLine, file, {FLEET_HOME: join(dir, 'home')}),
    {
      home: join(dir, 'home'),
      listen: {address: 'http://127.0.0.1:7000', host: '127.0.0.1'},
      image: 'node:26.9.0-trixie',
      driver: 'local',
      auth: {kind: 'file', path: join(dir, 'team.json')},
      owner: 'ops',
    },
  );
  assert.deepEqual(
    mergeConfig([
      commandLineLayer({}, dir),
      environmentLayer({}),
      await loadGatewayConfig(file),
    ]).listen,
    {
      address: 'https://0.0.0.0:7443',
      host: '0.0.0.0',
      tls: {cert: join(dir, 'cert.pem'), key: join(dir, 'key.pem')},
    },
  );
  assert.deepEqual(
    mergeConfig([
      commandLineLayer(
        {
          listen: 'https://[::1]:7443',
          'tls-cert': 'c.pem',
          'tls-key': 'k.pem',
        },
        dir,
      ),
    ]).listen,
    {
      address: 'https://[::1]:7443',
      host: '::1',
      tls: {cert: join(dir, 'c.pem'), key: join(dir, 'k.pem')},
    },
  );
  assert.deepEqual(mergeConfig([environmentLayer({FLEET_HOME: dir})]), {
    home: dir,
    image: DEFAULT_IMAGE,
    driver: 'docker',
    auth: {kind: 'file', path: join(dir, 'users.json')},
    owner: userInfo().username,
  });
});
