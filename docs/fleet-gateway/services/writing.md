# Writing a service

How to write a service of the gateway (docs/fleet-gateway/services/index.md) in a
repository of its own, from fleet's published packages: its schema, its
fleet server, and its test. fleet-notes, in a repository of its own
(https://github.com/TauFleet/notes), is the service this walks through,
and its files the project's.

A service is a Connect service, with fleet's parts around it:

| Part | Whose |
|---|---|
| The schema, `proto/`, and buf's `buf.yaml` | protobuf's: its comments are what a box's agent reads, in the client's `index.d.ts` |
| Its code, `src/gen/…_pb.ts` | protoc-gen-es's |
| The schema as its server stages it, `src/gen/descriptors.ts` | the fleet SDK's `protoc-gen-fleet` |
| The routes, `router.service(Notes, { … })`, and their errors, `ConnectError` | Connect's |
| Who calls, `boxOf(ctx)`, `userOf(ctx)` and `callerOf(ctx)` | the fleet SDK's |
| The service's definition, and serving it, `fleet.serve(definition)` | the fleet SDK's |
| Its test's gateway, `TestGateway` | `@sleepymug/fleet-gateway/testing`'s |
| Its client in a box, `@fleet/<name>`, and its part of the box's README | the gateway's, made from the schema |

## The project

A service's repository is a node package of its own:

- `package.json` (https://github.com/TauFleet/notes/blob/main/package.json): the server is the
  package's command; Connect and protobuf are the service's own, which
  the fleet SDK, `@sleepymug/fleet`, takes as peers, so that the service's
  generated code, its routes and the fleet SDK share one of each;
  `@sleepymug/fleet-gateway` is a dev dependency alone, for the test's
  gateway.
- `tsconfig.json` (https://github.com/TauFleet/notes/blob/main/tsconfig.json): sources in `src`,
  imported by their `.ts` names, built into `lib`.
- `buf.yaml` (https://github.com/TauFleet/notes/blob/main/buf.yaml): the schema's module, `proto/`,
  and its lint.
- `buf.gen.yaml` (https://github.com/TauFleet/notes/blob/main/buf.gen.yaml): `pnpm gen` runs
  protoc-gen-es, for the code, and the fleet SDK's protoc-gen-fleet, for
  `descriptors.ts`, into `src/gen`, which `clean` empties first:

  ```yaml
  version: v2
  clean: true
  plugins:
    - local: protoc-gen-es
      out: src/gen
      opt: [target=ts, import_extension=ts]
    - local: protoc-gen-fleet
      out: src/gen
  ```

## The schema

`proto/notes/v1/notes.proto` (https://github.com/TauFleet/notes/blob/main/proto/notes/v1/notes.proto):
the service, its methods and their messages, any protobuf has, streams
too. The gateway makes the client of the schema a box's programs import,
and its declarations, `index.d.ts`, the one thing an agent reads of the
service: each comment, the service's, a method's, a message's, a field's,
is said there, so write them for whoever writes a program against them,
what a call does, and what each field means.

`pnpm gen` makes `src/gen` again: commit it with the protos, or make it in
the build.

## The routes

`src/service.ts` (https://github.com/TauFleet/notes/blob/main/src/service.ts): the routes are Connect's,
as any connect-node server has them, taking and giving the generated
messages; a call refused is a `ConnectError`. What fleet adds is who calls:

- `boxOf(ctx)`, the box a call comes from, `{ id, labels, owner }`, as the
  gateway knows it, never as the box says, a call from a client of the
  gateway refused;
- `userOf(ctx)`, the user every call is of, the box's owner or the
  client's user;
- `callerOf(ctx)`, the caller whoever it is, a box or a client, as the
  host's own commands are;
- `holds(ctx, cap)` and `needCap(ctx, cap, what)`, whether the caller holds
  a cap of the service's, `<class>` or `<class>/<param>`, and a refusal
  unless it does; `holderOf(ctx)`, the caller as a holder, to create an
  instance for (docs/fleet-gateway/caps.md).

The model in a box controls everything in it, so a service checks what a
box sends, and decides what a box may do by the box the gateway says it
is, and the caps it holds of the service: fleet-notes gives each box a
notebook of its own, named by its id. Every box holding a service's `call`
(docs/fleet-gateway/caps.md) can call it.

```ts
routes: router =>
  router.service(Notes, {
    add: (req, ctx) => noteOf(notebooks.add(boxOf(ctx).id, req.text, req.tags)),
    tagged: (req, ctx) => ({notes: notebooks.tagged(boxOf(ctx).id, req.tag).map(noteOf)}),
  }),
```

## The definition

The same file gives the service as the fleet SDK serves it, a
`ServiceDefinition` (docs/fleet-gateway/services/index.md):

```ts
export function notesService(notebooks: Notebooks): ServiceDefinition {
  return {
    name: 'notes',            // its path, /services/notes/, and its client, @fleet/notes
    description: DESCRIPTION, // what it is, in a sentence, for the box's README
    schema: descriptors(),    // src/gen/descriptors.ts
    services: [Notes],        // the protobuf services it serves
    routes: router => …,
  };
}
```

`caps` declares the service's classes of caps beside `call`, by name: a
singular one, `{ description, defaults }`, granted to the holders its
`defaults` say as each is made, `admin`, `user` and `box`, a box whose maker
holds it, each false unless said; or a parameterized one, `{ description,
parameterized: true }`, whose instances its server creates with the
client's `fleet.caps.create({ cap: '<service>:<class>/<param>', holder:
holderOf(ctx) })`, granted to the caller and its line, and destroys with
`fleet.caps.destroy`. `call` is the SDK's `DEFAULT_CALL`, every holder's,
unless `caps.call` says another (docs/fleet-gateway/caps.md).

`id` says which service it is, of those served by its name, and the caps held
of it are that id's. A service that keeps what its instances name on disk
makes an id once and keeps it there too, so that another folder's service by
the name has none of its caps. It is never made anew at each start, which
would undo every revoke; a service that keeps nothing, as notes, gives none.

A service with programs of its own for a box gives `package`, a node
package installed where the server runs, which the gateway copies into
each box at `/fleet/services/<name>`, its `bin` on the PATH:
`dirname(createRequire(import.meta.url).resolve('my-notes-box/package.json'))`.
It is copied as installed, never installed again, so it is built for linux
on the host's architecture; `commands` says what each of its commands does,
and `client`, if the package is the service's client, in place of the one
the gateway would make, how programs use it. `env` adds to the environment
of a box's every process.

A service whose agents the gateway's own service `tau` is to call is a
tau backend (docs/fleet-gateway/tau.md): its `services` include
`Agents` and `Runs` of `@sleepymug/tau/rpc`, its schema and routes tau's,
`descriptors()` and `routes(backendOf)`, or a schema and routes of its own
that hold them. Its `backendOf` reads who calls with `callerOf(ctx)`, as any
service's routes do, and the runs a caller reaches by the caps it holds,
`run/<id>`, as tau has a run its submitter's
(https://github.com/TauFleet/tau/blob/dev/docs/spec/protocol.md#a-runs-life).

## The server

`src/main.ts` (https://github.com/TauFleet/notes/blob/main/src/main.ts): connect to the gateway, serve
the service, and wait to be stopped.

```ts
const fleet = await Fleet.connect({log});             // the gateway's address, $FLEET_ADDRESS, or ~/.fleet/fleet.sock
await fleet.serve(notesService(new Notebooks()));     // registered once it settles
// … until SIGINT or SIGTERM
await fleet.close();
```

`serve` stages the service's spec, uploads its package if the gateway
lacks it, and opens a tunnel to the gateway, over which the gateway calls
the server; a tunnel lost, as when the gateway restarts, is opened again.
The server listens on nothing, so it runs wherever it can reach the
gateway's socket.

## The test

`src/notes.test.ts` (https://github.com/TauFleet/notes/blob/main/src/notes.test.ts): a gateway of the
test's own, `TestGateway` (docs/fleet-gateway/index.md), serves the service as its
server does, and a box, holding its `call` as every box does, runs a
program that imports its client, as an agent's would.

```ts
const gateway = await TestGateway.open()
t.after(() => gateway.close())
await gateway.fleet.serve(notesService(new Notebooks()))
const box = await gateway.box()
assert.equal(await box.run("import { notes } from '@fleet/notes'; console.log((await notes.add({ text: 'hi' })).id)"), '1\n')
```

Its boxes are local ones, folders, whose programs run on this machine as
the test's user.

## Running it

With the gateway running, `fleet-gateway`, and the server, `my-notes`, a box
made then holds its `call`, and has its client:

```
$ fleet service list
$ fleet box create
$ fleet box sh <box>
# cat /fleet/README.md
```

## What to know

- **A service keeps its state where it chooses**: fleet gives it no place,
  the gateway's home being the gateway's own. fleet-notes, a demo, keeps
  its notebooks in memory.
- **A box's clients are its services' as it starts**
  (docs/fleet-gateway/services/index.md): a schema changed reaches the boxes
  started after its server serves it, and a box started before calls the
  server with the client it has. Keep the schema compatible, as protobuf
  has it, `buf breaking` against the last release.
- **One server a name.** A second server of a name another serves is
  refused, `NAME_TAKEN`; a server under work serves to a gateway of its
  own: `fleet-gateway` with `$FLEET_HOME` a folder of its own, and the server
  with `$FLEET_ADDRESS` its `fleet.sock`.
- **Connect and protobuf at any version since fleet's**, `^2.17.0` and
  `^2.3.0`, the service's own and the fleet SDK's alike; `@connectrpc/connect`
  and `@connectrpc/connect-node` at the same version.
