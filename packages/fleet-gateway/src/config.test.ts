import assert from 'node:assert/strict';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {homedir, tmpdir} from 'node:os';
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

test("the gateway's config file says its home, port, certificate, image, driver and authenticator, its paths relative to the file", async t => {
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
      providers: {},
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
    providers: {},
  });
});

test("the config file says the models' lanes, how a call is tried again and how long a response falls silent before it is given up, their custom providers, and overrides of pi-ai's own models, as pi's models.json has them", async t => {
  const dir = await mkdtemp(join(tmpdir(), 'fleet-config-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  const file = join(dir, 'config.yaml');
  await writeFile(
    file,
    [
      'lanes: 4',
      'retry: {retries: 3, delayMs: 200}',
      'stallMs: 60000',
      'providers:',
      '  local:',
      '    api: openai-completions',
      '    baseUrl: http://localhost:11434/v1',
      '    apiKey: OLLAMA_API_KEY',
      '    compat: {supportsDeveloperRole: false}',
      '    models:',
      '      - id: llama3.1:8b',
      '        name: Llama 3.1 8B',
      '        contextWindow: 128000',
      '  openai-codex:',
      '    modelOverrides:',
      '      gpt-6.2-astra: {contextWindow: 1000000}',
    ].join('\n'),
  );
  const {lanes, retry, stallMs, providers} = mergeConfig([
    await loadGatewayConfig(file),
  ]);
  assert.equal(lanes, 4);
  assert.deepEqual(retry, {retries: 3, delayMs: 200, maxDelayMs: 60000});
  assert.equal(stallMs, 60000);
  assert.deepEqual(providers, {
    local: {
      api: 'openai-completions',
      baseUrl: 'http://localhost:11434/v1',
      apiKey: 'OLLAMA_API_KEY',
      compat: {supportsDeveloperRole: false},
      models: [
        {id: 'llama3.1:8b', name: 'Llama 3.1 8B', contextWindow: 128000},
      ],
    },
    'openai-codex': {
      modelOverrides: {'gpt-6.2-astra': {contextWindow: 1000000}},
    },
  });
});
