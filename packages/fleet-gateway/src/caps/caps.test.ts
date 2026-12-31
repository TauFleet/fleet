import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test, type TestContext} from 'node:test';
import {parseCap} from '@sleepymug/fleet-protocol/wire';
import type {BoxRecord} from '../boxes/records.ts';
import {Database} from '../db/database.ts';
import type {Records} from '../db/records.ts';
import {forgetBox} from '../boxes/factory.ts';
import {systemPlatform} from '../platform.ts';
import type {Principal} from '../users/principal.ts';
import {Users} from '../users/users.ts';
import {Caps, heldOfSpace} from './caps.ts';
import type {CapClassSpec} from './classes.ts';
import {declare} from './granting.ts';
import type {Declaration} from './spaces.ts';

const EVERYONE = {admin: true, user: true, box: true};
const ADMINS = {admin: true, user: false, box: false};
const NONE = {admin: false, user: false, box: false};

/** The gateway's own classes, as a test's gateway declares them. */
const FLEET: Declaration = {
  service: 'fleet',
  classes: [
    {
      name: 'call',
      description: 'the API',
      defaults: {admin: true, user: true, box: false},
    },
    {name: 'box', description: 'a box'},
    {name: 'images.admin', description: 'images', defaults: ADMINS},
  ],
};

/** A digest, of a spec and a tree that say nothing. */
const DIGEST = '0'.repeat(64);

/** A private service of alice's, `name`, its classes `classes`. */
function alices(name: string, classes: CapClassSpec[]): Declaration {
  const service = {service: name, user: 'alice', serverUser: 'alice'};
  return {...service, spec: DIGEST, classes};
}

/** What the records of a test's boxes and services refer to. */
async function addReferred(records: Records): Promise<void> {
  await records.trees.add(DIGEST, new Date());
  await records.specs.add({
    digest: DIGEST,
    name: 'any',
    description: '',
    services: [],
    package: '',
    env: {},
    commands: {},
    client: 'says how',
    generated: '',
    public: false,
    caps: [],
  });
}

/** The record of box `id`, but whose it is. */
function boxOf(id: string): Omit<BoxRecord, 'owner' | 'parents'> {
  return {
    id,
    image: 'default',
    imageId: 'local',
    imageRef: 'local',
    imageDescription: '',
    node: '/usr/bin/node',
    nodeVersion: 'v26.0.0',
    helper: DIGEST,
    labels: {},
    env: {},
    tokenHash: `of ${id}`,
    mounts: [],
    createdAt: new Date().toISOString(),
  };
}

/** Users and caps in a folder of a test's, over the services it registers. */
async function opened(t: TestContext): Promise<{
  caps: Caps;
  users: Users;
  /** Register a service, its caps declared. */
  register: (service: Declaration) => Promise<void>;
  /** Take a service's tunnel down. */
  drop: (service: Declaration) => void;
  /** Make a box of `owner`'s, for `maker`, as the gateway does. */
  box: (
    id: string,
    owner: string,
    options?: {maker?: string; grant?: string[]; revoke?: string[]},
  ) => Promise<Principal>;
  /** Remove a box. */
  removeBox: (id: string) => Promise<void>;
  /** The caps of the same home, opened again once these are closed. */
  reopen: () => Promise<Caps>;
}> {
  const dir = await mkdtemp(join(tmpdir(), 'fleet-caps-'));
  const file = join(dir, 'fleet.db');
  let db = await Database.open(file);
  t.after(async () => {
    await db.close();
    await rm(dir, {recursive: true, force: true});
  });
  await db.transaction(async records => {
    await addReferred(records);
    await declare(records, FLEET);
  });
  const live = new Map<string, Declaration>([['/fleet', FLEET]]);
  const key = ({user = '', service}: Declaration): string =>
    `${user}/${service}`;
  const services = {
    resolve: (service: string, user: string) =>
      live.get(`${user}/${service}`) ?? live.get(`/${service}`),
    served: (service: string, user: string) =>
      [...live.values()].find(
        each => each.service === service && each.serverUser === user,
      ),
  };
  const caps = new Caps(db, services);
  return {
    caps,
    users: new Users(
      db,
      systemPlatform(() => {}),
    ),
    register: async service => {
      await db.transaction(records => declare(records, service));
      live.set(key(service), service);
    },
    drop: service => {
      live.delete(key(service));
    },
    box: async (id, owner, {maker, grant = [], revoke = []} = {}) => {
      await db.transaction(async records => {
        const of =
          maker === undefined ? undefined : await records.boxes.get(maker);
        const parents = of === undefined ? [] : [of.id, ...of.parents];
        const made = {...boxOf(id), owner, parents};
        await records.boxes.add(made);
        const by = {user: owner, box: maker};
        await caps.grantBox(records, made, by, {grant, revoke});
      });
      return {user: owner, box: id};
    },
    removeBox: id => forgetBox(db, id),
    reopen: async () => {
      await db.close();
      db = await Database.open(file);
      return new Caps(db, services);
    },
  };
}

async function held(caps: Caps, holder: Principal): Promise<string[]> {
  const listed = await caps.list(holder, holder);
  return listed.map(({cap}) => cap);
}

async function holds(
  caps: Caps,
  holder: Principal,
  name: string,
): Promise<boolean> {
  return await caps.holds(holder, parseCap(name) ?? assert.fail(name));
}

test('a user added is granted the defaults of its kind, the admin the admin’s', async t => {
  const {caps, users} = await opened(t);
  await users.addAdmin('root');
  await users.add('alice');
  assert.deepEqual(await held(caps, {user: 'root'}), [
    'fleet:call',
    'fleet:images.admin',
  ]);
  assert.deepEqual(await held(caps, {user: 'alice'}), ['fleet:call']);
});

test('a box is granted the defaults its maker holds, those granted, less those revoked, and its maker’s line its fleet:box', async t => {
  const {caps, users, register, box} = await opened(t);
  await users.addAdmin('root');
  await register({
    service: 'notes',
    serverUser: 'root',
    spec: DIGEST,
    classes: [
      {name: 'call', description: 'notes', defaults: EVERYONE},
      {name: 'edit', description: 'edits', defaults: EVERYONE},
    ],
  });
  const made = await box('box-1', 'root', {
    grant: ['fleet:call', 'fleet:images.admin'],
    revoke: ['notes:edit'],
  });
  assert.deepEqual(await held(caps, made), [
    'fleet:call',
    'fleet:images.admin',
    'notes:call',
  ]);
  const child = await box('box-2', 'root', {maker: 'box-1'});
  assert.deepEqual(await held(caps, child), ['notes:call']);
  assert.ok(await holds(caps, made, 'fleet:box/box-2'));
  assert.ok(await holds(caps, {user: 'root'}, 'fleet:box/box-1'));
  assert.ok(await holds(caps, {user: 'root'}, 'fleet:box/box-2'));
});

test("an instance a service creates is granted to its holder's line, and stays its user's once the box is gone", async t => {
  const {caps, users, register, box, removeBox} = await opened(t);
  const tasks = alices('tasks', [
    {name: 'call', description: 'tasks', defaults: EVERYONE},
    {name: 'task', description: 'a task'},
  ]);
  await users.add('alice');
  await register(tasks);
  const parent = await box('box-1', 'alice');
  const child = await box('box-2', 'alice', {maker: 'box-1'});
  await caps.create({user: 'alice'}, 'tasks:task/one', child);
  assert.deepEqual(heldOfSpace(await caps.heldOf(child, 'tasks'), tasks), [
    'call',
    'task/one',
  ]);
  assert.ok(await holds(caps, parent, 'tasks:task/one'));
  await removeBox('box-2');
  assert.ok(await holds(caps, {user: 'alice'}, 'tasks:task/one'));
  await caps.destroy({user: 'alice'}, 'tasks:task/one');
  assert.deepEqual(await held(caps, {user: 'alice'}), [
    'fleet:box/box-1',
    'fleet:call',
    'tasks:call',
  ]);
});

test('a class declared first is granted to every holder there is, as if made now; declared again, it keeps what was revoked', async t => {
  const {caps, users, register, drop, box} = await opened(t);
  await users.add('alice');
  const made = await box('box-1', 'alice');
  const notes = alices('notes', [
    {name: 'call', description: 'notes', defaults: EVERYONE},
  ]);
  await register(notes);
  assert.ok(await holds(caps, made, 'notes:call'));
  await caps.revoke({user: 'alice'}, made, 'notes:call');
  drop(notes);
  await register(notes);
  assert.ok(await holds(caps, {user: 'alice'}, 'notes:call'));
  assert.ok(!(await holds(caps, made, 'notes:call')));
});

test('a class declared first is not granted a box whose maker is gone, nor one made for that box', async t => {
  const {caps, users, register, box, removeBox} = await opened(t);
  await users.add('alice');
  await box('box-1', 'alice');
  const child = await box('box-2', 'alice', {maker: 'box-1'});
  const grandchild = await box('box-3', 'alice', {maker: 'box-2'});
  await removeBox('box-1');
  await register(
    alices('notes', [{name: 'call', description: 'notes', defaults: EVERYONE}]),
  );
  assert.ok(await holds(caps, {user: 'alice'}, 'notes:call'));
  assert.deepEqual(await held(caps, grandchild), []);
  assert.deepEqual(await held(caps, child), ['fleet:box/box-3']);
});

test('a user added, or a box made, while a service is down is granted its defaults, held once it is back', async t => {
  const {caps, users, register, drop, box} = await opened(t);
  await users.addAdmin('root');
  const notes: Declaration = {
    service: 'notes',
    serverUser: 'root',
    spec: DIGEST,
    classes: [{name: 'call', description: 'notes', defaults: EVERYONE}],
  };
  await register(notes);
  drop(notes);
  await users.add('alice');
  const made = await box('box-1', 'alice');
  await register(notes);
  assert.ok(await holds(caps, {user: 'alice'}, 'notes:call'));
  assert.ok(await holds(caps, made, 'notes:call'));
});

test('a cap is granted and revoked while its service is down, as a box is made and after, and counts once it is back', async t => {
  const {caps, users, register, drop, box, reopen} = await opened(t);
  const notes = alices('notes', [
    {name: 'call', description: 'notes', defaults: EVERYONE},
    {name: 'edit', description: 'edits', defaults: {...NONE, user: true}},
  ]);
  await users.add('alice');
  await register(notes);
  const first = await box('box-1', 'alice');
  drop(notes);
  const second = await box('box-2', 'alice', {grant: ['notes:edit']});
  await caps.grant({user: 'alice'}, first, 'notes:edit');
  await caps.revoke({user: 'alice'}, first, 'notes:call');
  assert.deepEqual(await caps.list(first, first), [
    {cap: 'notes:edit', description: 'edits', registered: false},
  ]);
  const again = await reopen();
  await register(notes);
  assert.deepEqual(await again.list(first, first), [
    {cap: 'notes:edit', description: 'edits', registered: true},
  ]);
  assert.deepEqual(await held(again, second), ['notes:call', 'notes:edit']);
});

test('a cap is of the service its name resolved to as it was granted, by its id: another by the name starts afresh, and the first, back, has its own', async t => {
  const {caps, users, register, drop, box} = await opened(t);
  const classes = [
    {name: 'call', description: 'notes', defaults: EVERYONE},
    {name: 'edit', description: 'edits', defaults: {...NONE, user: true}},
  ];
  const one = {...alices('notes', classes), id: 'one'};
  const two = {...alices('notes', classes), id: 'two'};
  await users.add('alice');
  await register(one);
  const made = await box('box-1', 'alice', {revoke: ['notes:call']});
  drop(one);
  // The one registered last by the name, though none is now.
  await caps.grant({user: 'alice'}, made, 'notes:edit');
  await register(two);
  assert.deepEqual(await held(caps, made), ['notes:call']);
  drop(two);
  await register(one);
  assert.deepEqual(await held(caps, made), ['notes:edit']);
});

test('a class its spec no longer declares is gone, and declared again is granted afresh', async t => {
  const {caps, users, register} = await opened(t);
  await users.add('alice');
  const call = {name: 'call', description: 'notes', defaults: EVERYONE};
  const edit = {name: 'edit', description: 'edits', defaults: EVERYONE};
  await register(alices('notes', [call, edit]));
  await register(alices('notes', [call]));
  assert.deepEqual(await held(caps, {user: 'alice'}), [
    'fleet:call',
    'notes:call',
  ]);
  await register(alices('notes', [call, edit]));
  assert.deepEqual(await held(caps, {user: 'alice'}), [
    'fleet:call',
    'notes:call',
    'notes:edit',
  ]);
});

test('a user that becomes the admin is granted the admin’s; one that no longer is loses them, with its boxes', async t => {
  const {caps, users, box} = await opened(t);
  await users.add('alice');
  await users.setAdmin('alice');
  const made = await box('box-1', 'alice', {grant: ['fleet:images.admin']});
  assert.ok(await holds(caps, made, 'fleet:images.admin'));
  await users.add('bob');
  await users.setAdmin('bob');
  assert.ok(await holds(caps, {user: 'bob'}, 'fleet:images.admin'));
  assert.deepEqual(await held(caps, {user: 'alice'}), [
    'fleet:box/box-1',
    'fleet:call',
  ]);
  assert.deepEqual(await held(caps, made), []);
});

test('a box’s manager grants it what it holds, and its service’s server what it serves', async t => {
  const {caps, users, register, box} = await opened(t);
  await users.add('alice');
  await register(
    alices('notes', [
      {name: 'call', description: 'notes', defaults: EVERYONE},
      {name: 'edit', description: 'edits', defaults: NONE},
    ]),
  );
  await box('box-1', 'alice', {revoke: ['notes:call']});
  const child = await box('box-2', 'alice', {maker: 'box-1'});
  await caps.grant({user: 'alice'}, child, 'notes:call');
  assert.ok(await holds(caps, child, 'notes:call'));
  await caps.grant({user: 'alice'}, child, 'notes:edit');
  assert.ok(await holds(caps, child, 'notes:edit'));
});

test('the caps kept are held again by caps opened after', async t => {
  const {caps, users, box, reopen} = await opened(t);
  await users.add('alice');
  const made = await box('box-1', 'alice', {grant: ['fleet:call']});
  const before = await held(caps, {user: 'alice'});
  const again = await reopen();
  assert.deepEqual(await held(again, {user: 'alice'}), before);
  assert.deepEqual(await held(again, made), ['fleet:call']);
});
