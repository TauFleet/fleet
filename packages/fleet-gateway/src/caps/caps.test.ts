import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test, type TestContext} from 'node:test';
import {parseCap} from '@sleepymug/fleet-protocol/wire';
import type {Principal} from '../auth/principal.ts';
import {type CapBox, type CapClassSpec, Caps, type Space} from './caps.ts';

const EVERYONE = {admin: true, user: true, boxByUser: true, boxByBox: true};
const ADMINS = {admin: true, user: false, boxByUser: true, boxByBox: true};
const NONE = {admin: false, user: false, boxByUser: false, boxByBox: false};

/** The gateway's own classes, as a test's gateway declares them. */
const FLEET: Space = {
  service: 'fleet',
  classes: [
    {
      name: 'call',
      description: 'the API',
      defaults: {admin: true, user: true, boxByUser: false, boxByBox: false},
    },
    {name: 'box', description: 'a box'},
    {name: 'images.admin', description: 'images', defaults: ADMINS},
  ],
};

/** A private service of alice's, `name`, its classes `classes`. */
function alices(name: string, classes: CapClassSpec[]): Space {
  return {service: name, user: 'alice', server: 'alice', classes};
}

/** Caps in a folder of a test's, over the services it registers. */
async function opened(t: TestContext): Promise<{
  caps: Caps;
  /** Register a service, its caps declared. */
  register: (space: Space) => Promise<void>;
  /** Take a service's tunnel down. */
  drop: (space: Space) => void;
  /** Make a box of `owner`'s, for `maker`, as the gateway does. */
  box: (
    id: string,
    owner: string,
    options?: {maker?: string; grant?: string[]; revoke?: string[]},
  ) => Promise<Principal>;
  /** The caps kept, as a gateway opened after has them. */
  reopen: () => Promise<Caps>;
}> {
  const dir = await mkdtemp(join(tmpdir(), 'fleet-caps-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  const live = new Map<string, Space>([['/fleet', FLEET]]);
  const key = (space: Space): string => `${space.user ?? ''}/${space.service}`;
  const boxes: CapBox[] = [];
  const deps = {
    file: join(dir, 'caps.json'),
    resolve: (service: string, user: string) =>
      live.get(`${user}/${service}`) ?? live.get(`/${service}`),
    served: (service: string, server: string) =>
      [...live.values()].find(
        space => space.service === service && space.server === server,
      ),
  };
  const make = async (): Promise<Caps> => {
    const caps = new Caps(deps, await Caps.read(deps.file), boxes);
    await caps.declare(FLEET);
    return caps;
  };
  const caps = await make();
  return {
    caps,
    register: async space => {
      live.set(key(space), space);
      await caps.declare(space);
    },
    drop: space => {
      live.delete(key(space));
    },
    box: async (id, owner, {maker, grant = [], revoke = []} = {}) => {
      const parents =
        maker === undefined
          ? undefined
          : [maker, ...(boxes.find(box => box.id === maker)?.parents ?? [])];
      const made: CapBox =
        parents === undefined ? {id, owner} : {id, owner, parents};
      const by = maker === undefined ? {id: owner} : {id: owner, box: maker};
      await caps.made(made, by, {grant, revoke});
      boxes.push(made);
      return {id: owner, box: id};
    },
    reopen: make,
  };
}

function held(caps: Caps, holder: Principal): string[] {
  return caps.list(holder).map(({cap}) => cap);
}

function holds(caps: Caps, holder: Principal, name: string): boolean {
  return caps.holds(holder, parseCap(name) ?? assert.fail(name));
}

test('a user known first is granted the defaults of its kind, the admin the admin’s', async t => {
  const {caps} = await opened(t);
  await caps.know('root', 'root');
  await caps.know('alice', 'root');
  assert.deepEqual(held(caps, {id: 'root'}), [
    'fleet:call',
    'fleet:images.admin',
  ]);
  assert.deepEqual(held(caps, {id: 'alice'}), ['fleet:call']);
});

test('a box is granted the defaults its maker holds, those granted, less those revoked, and its maker’s line its fleet:box', async t => {
  const {caps, register, box} = await opened(t);
  await register({
    service: 'notes',
    server: 'root',
    classes: [
      {name: 'call', description: 'notes', defaults: EVERYONE},
      {name: 'edit', description: 'edits', defaults: EVERYONE},
    ],
  });
  await caps.know('root', 'root');
  const made = await box('box-1', 'root', {
    grant: ['fleet:call'],
    revoke: ['notes:edit'],
  });
  assert.deepEqual(held(caps, made), [
    'fleet:call',
    'fleet:images.admin',
    'notes:call',
  ]);
  const child = await box('box-2', 'root', {maker: 'box-1'});
  assert.deepEqual(held(caps, child), ['fleet:images.admin', 'notes:call']);
  assert.ok(holds(caps, made, 'fleet:box/box-2'));
  assert.ok(holds(caps, {id: 'root'}, 'fleet:box/box-1'));
  assert.ok(holds(caps, {id: 'root'}, 'fleet:box/box-2'));
});

test("an instance a service creates is granted to its holder's line, and stays its user's once the box is gone", async t => {
  const {caps, register, box} = await opened(t);
  const tasks = alices('tasks', [
    {name: 'call', description: 'tasks', defaults: EVERYONE},
    {name: 'task', description: 'a task'},
  ]);
  await register(tasks);
  await caps.know('alice', undefined);
  const parent = await box('box-1', 'alice');
  const child = await box('box-2', 'alice', {maker: 'box-1'});
  await caps.create({id: 'alice'}, 'tasks:task/one', child);
  assert.deepEqual(caps.heldOf(child, tasks), ['call', 'task/one']);
  assert.ok(holds(caps, parent, 'tasks:task/one'));
  await caps.gone('box-2');
  assert.ok(holds(caps, {id: 'alice'}, 'tasks:task/one'));
  await caps.destroy({id: 'alice'}, 'tasks:task/one');
  assert.deepEqual(held(caps, {id: 'alice'}), [
    'fleet:box/box-1',
    'fleet:call',
    'tasks:call',
  ]);
});

test('a class declared first is granted to every holder there is, as if made now; declared again, it keeps what was revoked', async t => {
  const {caps, register, drop, box} = await opened(t);
  await caps.know('alice', undefined);
  const made = await box('box-1', 'alice');
  const notes = alices('notes', [
    {name: 'call', description: 'notes', defaults: EVERYONE},
  ]);
  await register(notes);
  assert.ok(holds(caps, made, 'notes:call'));
  await caps.revoke({id: 'alice'}, made, 'notes:call');
  drop(notes);
  await register(notes);
  assert.ok(holds(caps, {id: 'alice'}, 'notes:call'));
  assert.ok(!holds(caps, made, 'notes:call'));
});

test('a user known, or a box made, while a service is down is granted its defaults, held once it is back', async t => {
  const {caps, register, drop, box} = await opened(t);
  const notes = alices('notes', [
    {name: 'call', description: 'notes', defaults: EVERYONE},
  ]);
  await register(notes);
  drop(notes);
  await caps.know('alice', undefined);
  const made = await box('box-1', 'alice');
  await register(notes);
  assert.ok(holds(caps, {id: 'alice'}, 'notes:call'));
  assert.ok(holds(caps, made, 'notes:call'));
});

test('a cap is granted and revoked while its service is down, as a box is made and after, and counts once it is back', async t => {
  const {caps, register, drop, box, reopen} = await opened(t);
  const notes = alices('notes', [
    {name: 'call', description: 'notes', defaults: EVERYONE},
    {name: 'edit', description: 'edits', defaults: {...NONE, user: true}},
  ]);
  await register(notes);
  await caps.know('alice', undefined);
  const first = await box('box-1', 'alice');
  drop(notes);
  const second = await box('box-2', 'alice', {grant: ['notes:edit']});
  await caps.grant({id: 'alice'}, first, 'notes:edit');
  await caps.revoke({id: 'alice'}, first, 'notes:call');
  assert.deepEqual(caps.list(first), [
    {cap: 'notes:edit', description: 'edits', registered: false},
  ]);
  const again = await reopen();
  await register(notes);
  assert.deepEqual(again.list(first), [
    {cap: 'notes:edit', description: 'edits', registered: true},
  ]);
  assert.deepEqual(held(again, second), ['notes:call', 'notes:edit']);
});

test('a cap is of the service its name resolved to as it was granted, by its id: another by the name starts afresh, and the first, back, has its own', async t => {
  const {caps, register, drop, box} = await opened(t);
  const classes = [
    {name: 'call', description: 'notes', defaults: EVERYONE},
    {name: 'edit', description: 'edits', defaults: {...NONE, user: true}},
  ];
  const one = {...alices('notes', classes), id: 'one'};
  const two = {...alices('notes', classes), id: 'two'};
  await register(one);
  await caps.know('alice', undefined);
  const made = await box('box-1', 'alice', {revoke: ['notes:call']});
  drop(one);
  // The one registered last by the name, though none is now.
  await caps.grant({id: 'alice'}, made, 'notes:edit');
  await register(two);
  assert.deepEqual(held(caps, made), ['notes:call']);
  drop(two);
  await register(one);
  assert.deepEqual(held(caps, made), ['notes:edit']);
});

test('a class its spec no longer declares is gone, and declared again is granted afresh', async t => {
  const {caps, register} = await opened(t);
  await caps.know('alice', undefined);
  const call = {name: 'call', description: 'notes', defaults: EVERYONE};
  const edit = {name: 'edit', description: 'edits', defaults: EVERYONE};
  await register(alices('notes', [call, edit]));
  await register(alices('notes', [call]));
  assert.deepEqual(held(caps, {id: 'alice'}), ['fleet:call', 'notes:call']);
  await register(alices('notes', [call, edit]));
  assert.deepEqual(held(caps, {id: 'alice'}), [
    'fleet:call',
    'notes:call',
    'notes:edit',
  ]);
});

test('a user that becomes the admin is granted the admin’s; one that no longer is loses them, with its boxes', async t => {
  const {caps, box} = await opened(t);
  await caps.know('alice', undefined);
  await caps.know('alice', 'alice');
  const made = await box('box-1', 'alice');
  assert.ok(holds(caps, made, 'fleet:images.admin'));
  await caps.know('bob', 'bob');
  assert.ok(holds(caps, {id: 'bob'}, 'fleet:images.admin'));
  assert.deepEqual(held(caps, {id: 'alice'}), [
    'fleet:box/box-1',
    'fleet:call',
  ]);
  assert.deepEqual(held(caps, made), []);
});

test('a box’s manager grants it what it holds, and its service’s server what it serves', async t => {
  const {caps, register, box} = await opened(t);
  await register(
    alices('notes', [
      {name: 'call', description: 'notes', defaults: EVERYONE},
      {name: 'edit', description: 'edits', defaults: NONE},
    ]),
  );
  await caps.know('alice', undefined);
  await box('box-1', 'alice', {revoke: ['notes:call']});
  const child = await box('box-2', 'alice', {maker: 'box-1'});
  await caps.grant({id: 'alice'}, child, 'notes:call');
  assert.ok(holds(caps, child, 'notes:call'));
  await caps.grant({id: 'alice'}, child, 'notes:edit');
  assert.ok(holds(caps, child, 'notes:edit'));
});

test('the caps kept are held again by caps opened after', async t => {
  const {caps, box, reopen} = await opened(t);
  await caps.know('alice', undefined);
  const made = await box('box-1', 'alice', {grant: ['fleet:call']});
  const again = await reopen();
  assert.deepEqual(held(again, {id: 'alice'}), held(caps, {id: 'alice'}));
  assert.deepEqual(held(again, made), ['fleet:call']);
});
