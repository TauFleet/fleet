import assert from 'node:assert/strict';
import test from 'node:test';
import {checkImage, NODE_FLOOR, nodeOf, PROBE_SCRIPT} from './compat.ts';

const PLATFORM = {os: 'linux', arch: 'x64'};
const IMAGE = {id: 'sha256:1', ...PLATFORM, entrypoint: []};

/** What the helper prints in the check: its line, after the entrypoint's. */
function said(report: object): {ran: true; stdout: string} {
  return {
    ran: true,
    stdout: `starting up\nfleet-helper-check ${JSON.stringify(report)}`,
  };
}
const RAN = said({uid: 0, gateway: true, token: true});

test("the oldest Node is fleet-box's engines' own", () => {
  assert.equal(NODE_FLOOR, '22.18');
});

test('an image with its platform, sh, kill, bash, GNU tar, a Node new enough and the helper running on it meets every requirement', () => {
  const probe = {
    ran: true as const,
    stdout:
      'node=/usr/local/bin/node\nkill=kill\nbash=/usr/bin/bash\nversion=v24.11.0\ntar=/usr/bin/tar\ntarversion=tar (GNU tar) 1.35',
  };
  assert.deepEqual(
    checkImage({
      platform: PLATFORM,
      image: IMAGE,
      probe,
      helper: RAN,
      helperUid: 0,
    }),
    [
      {
        name: 'platform',
        met: true,
        needs: 'linux/x64, as the boxes run',
        found: 'linux/x64',
      },
      {name: 'sh', met: true, needs: '/bin/sh', found: '/bin/sh'},
      {
        name: 'kill',
        met: true,
        needs: 'kill, in sh or on the PATH',
        found: 'kill, in sh',
      },
      {
        name: 'bash',
        met: true,
        needs: 'bash on the PATH',
        found: '/usr/bin/bash',
      },
      {
        name: 'tar',
        met: true,
        needs: 'GNU tar on the PATH',
        found: 'tar (GNU tar) 1.35 at /usr/bin/tar',
      },
      {
        name: 'node',
        met: true,
        needs: 'node 22.18 or later on the PATH',
        found: 'v24.11.0 at /usr/local/bin/node',
      },
      {
        name: 'helper',
        met: true,
        needs:
          'the helper run on that Node, as root, given $FLEET_GATEWAY and $FLEET_BOX_TOKEN',
        found: 'ran as root',
      },
    ],
  );
  assert.deepEqual(nodeOf(probe), {
    path: '/usr/local/bin/node',
    version: 'v24.11.0',
  });
});

test('a Node new enough is the oldest one or any later, by its minor version too', () => {
  for (const version of ['v22.18.0', 'v22.20.1', 'v23.0.0', 'v26.9.0']) {
    const [node] = checkImage({
      platform: PLATFORM,
      image: IMAGE,
      probe: {ran: true, stdout: `node=/usr/bin/node\nversion=${version}`},
      helper: RAN,
      helperUid: 0,
    }).filter(requirement => requirement.name === 'node');
    assert.equal(node?.met, true, version);
  }
});

test("an image's entrypoint that runs the helper as root, as its arguments, meets the helper's requirement", () => {
  const [helper] = checkImage({
    platform: PLATFORM,
    image: {...IMAGE, entrypoint: ['docker-entrypoint.sh']},
    probe: {ran: true, stdout: ''},
    helper: RAN,
    helperUid: 0,
  }).filter(requirement => requirement.name === 'helper');
  assert.deepEqual(helper, {
    name: 'helper',
    met: true,
    needs:
      'the helper run on that Node, through its entrypoint docker-entrypoint.sh, as root, given $FLEET_GATEWAY and $FLEET_BOX_TOKEN',
    found: 'ran as root, through its entrypoint docker-entrypoint.sh',
  });
});

test('the check says what an image lacks: its platform, a Node new enough, kill, bash, GNU tar, sh itself, or a helper that runs as a box runs it', () => {
  const unmet = (facts: Parameters<typeof checkImage>[0]) =>
    checkImage(facts)
      .filter(requirement => !requirement.met)
      .map(({name, found}) => `${name}: ${found}`);
  assert.deepEqual(
    unmet({
      platform: PLATFORM,
      image: {...IMAGE, arch: 'arm64'},
      probe: {
        ran: true,
        stdout:
          'node=/usr/bin/node\nkill=\nversion=v20.11.0\ntar=/bin/tar\ntarversion=tar (busybox) 1.36.1',
      },
      helper: {
        ran: false,
        error:
          '/usr/bin/node:1\n\u007fELF\u0002\u0001\ufffd\n^\n\nSyntaxError: Invalid or unexpected token\n    at wrapSafe (node:internal/modules/cjs/loader:1888:18)\n\nNode.js v20.11.0',
      },
      helperUid: 0,
    }),
    [
      'platform: linux/arm64',
      'kill: none',
      'bash: none',
      'tar: tar (busybox) 1.36.1 at /bin/tar',
      'node: v20.11.0 at /usr/bin/node',
      'helper: failed: /usr/bin/node:1 ^ SyntaxError: Invalid or unexpected token Node.js v20.11.0',
    ],
  );
  assert.deepEqual(
    unmet({
      platform: PLATFORM,
      image: IMAGE,
      probe: {ran: false, error: 'exec: "/bin/sh": no such file'},
      helperUid: 0,
    }),
    [
      'sh: none: exec: "/bin/sh": no such file',
      'kill: none',
      'bash: none',
      'tar: none',
      'node: none',
      'helper: not run, with no Node',
    ],
  );
  const entrypoint = {...IMAGE, entrypoint: ['/entrypoint.sh']};
  const probe = {ran: true as const, stdout: 'node=/usr/bin/node\nkill=kill'};
  assert.deepEqual(
    [
      {ran: true as const, stdout: 'serving on :8080'},
      said({uid: 999, gateway: true, token: true}),
      said({uid: 0, gateway: false, token: false}),
    ].flatMap(helper =>
      unmet({
        platform: PLATFORM,
        image: entrypoint,
        probe,
        helper,
        helperUid: 0,
      }).filter(line => line.startsWith('helper: ')),
    ),
    [
      'helper: never ran, through its entrypoint /entrypoint.sh',
      'helper: ran as uid 999, through its entrypoint /entrypoint.sh',
      'helper: ran without $FLEET_GATEWAY and $FLEET_BOX_TOKEN, through its entrypoint /entrypoint.sh',
    ],
  );
});

test("the probe runs as any POSIX sh runs it, and finds this machine's Node and bash", async () => {
  const {execFile} = await import('node:child_process');
  const {promisify} = await import('node:util');
  const {stdout} = await promisify(execFile)('/bin/sh', ['-c', PROBE_SCRIPT]);
  const node = nodeOf({ran: true, stdout});
  assert.ok(node?.path.startsWith('/'));
  assert.equal(node?.version, process.version);
  assert.match(stdout, /^bash=\/\S*bash$/mu);
});
