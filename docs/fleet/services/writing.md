# Writing a service

How to write a service of the gateway (docs/fleet/services/index.md) in a
repository of its own, from fleet's published packages: its schema, its
fleet server, and its test. fleet-notes (docs/fleet-notes/index.md, `services/notes`) is the
service this walks through; its sources are the code here. The files of
the project below are those `pnpm try:service`
(scripts/try-service-out-of-tree.mjs) builds fleet-notes' sources with, from
fleet's packages as packed, and tests.

A service is a Connect service, with fleet's parts around it:

| Part | Whose |
|---|---|
| The schema, `proto/`, and buf's `buf.yaml` | protobuf's: its comments are what a box's agent reads, in the client's `index.d.ts` |
| Its code, `src/gen/…_pb.ts` | protoc-gen-es's |
| The schema as its server stages it, `src/gen/descriptors.ts` | fleet-sdk's `protoc-gen-fleet` |
| The routes, `router.service(Notes, { … })`, and their errors, `ConnectError` | Connect's |
| Who calls, `boxOf(ctx)` and `callerOf(ctx)` | fleet-sdk's |
| The service's definition, and serving it, `fleet.serve(definition)` | fleet-sdk's |
| Its test's gateway, `TestGateway` | `@sleepymug/fleet/testing`'s |
| Its client in a box, `@fleet/<name>`, and its part of the box's README | the gateway's, made from the schema |

## The project

`package.json`: the server is the package's command; Connect and protobuf
are the service's own, which fleet-sdk takes as peers, so that the
service's generated code, its routes and fleet-sdk share one of each.

```json package.json
{
  "name": "my-notes",
  "version": "0.1.0",
  "type": "module",
  "bin": {
    "my-notes": "./lib/main.js"
  },
  "scripts": {
    "gen": "buf generate",
    "build": "tsc",
    "test": "tsc && node --test \"lib/**/*.test.js\""
  },
  "dependencies": {
    "@bufbuild/protobuf": "^2.17.0",
    "@connectrpc/connect": "^2.3.0",
    "@connectrpc/connect-node": "^2.3.0",
    "@sleepymug/fleet-sdk": "^0.0.1"
  },
  "devDependencies": {
    "@bufbuild/buf": "^1.75.0",
    "@bufbuild/protoc-gen-es": "^2.17.0",
    "@sleepymug/fleet": "^0.0.1",
    "@types/node": "^22.18.13",
    "typescript": "^6.0.3"
  }
}
```

`tsconfig.json`: sources in `src`, imported by their `.ts` names, built
into `lib`.

```json tsconfig.json
{
  "compilerOptions": {
    "target": "es2024",
    "module": "nodenext",
    "moduleResolution": "nodenext",
    "strict": true,
    "verbatimModuleSyntax": true,
    "rewriteRelativeImportExtensions": true,
    "skipLibCheck": true,
    "types": ["node"],
    "rootDir": "src",
    "outDir": "lib"
  },
  "include": ["src"]
}
```

`buf.yaml`, the schema's module, and its lint:

```yaml buf.yaml
version: v2
modules:
  - path: proto
lint:
  use:
    - STANDARD
```

`buf.gen.yaml`: `pnpm gen` runs protoc-gen-es, for the code, and
protoc-gen-fleet, for `descriptors.ts`, into `src/gen`, which `clean`
empties first.

```yaml buf.gen.yaml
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

`proto/notes/v1/notes.proto` (services/notes/proto/notes/v1/notes.proto):
the service, its methods and their messages, any protobuf has, streams
too. The gateway makes the client of the schema a box's programs import,
and its declarations, `index.d.ts`, the one thing an agent reads of the
service: each comment, the service's, a method's, a message's, a field's,
is said there, so write them for whoever writes a program against them,
what a call does, and what each field means.

`pnpm gen` makes `src/gen` again: commit it with the protos, or make it in
the build.

## The routes

`src/service.ts` (services/notes/src/service.ts): the routes are Connect's,
as any connect-node server has them, taking and giving the generated
messages; a call refused is a `ConnectError`. What fleet adds is who calls:

- `boxOf(ctx)`, the box a call comes from, `{ id, labels }`, as the gateway
  knows it, never as the box says, a call from a client of the gateway
  refused;
- `callerOf(ctx)`, the caller whoever it is, a box or a client, as the
  host's own commands are.

The model in a box controls everything in it, so a service checks what a
box sends, and decides what a box may do by the box the gateway says it
is: fleet-notes gives each box a notebook of its own, named by its id.
Every box made with a service can call it.

```ts
routes: router =>
  router.service(Notes, {
    add: (req, ctx) => noteOf(notebooks.add(boxOf(ctx).id, req.text, req.tags)),
    tagged: (req, ctx) => ({notes: notebooks.tagged(boxOf(ctx).id, req.tag).map(noteOf)}),
  }),
```

## The definition

The same file gives the service as fleet-sdk serves it, a
`ServiceDefinition` (docs/fleet/services/index.md):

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

A service with programs of its own for a box gives `package`, a node
package installed where the server runs, which the gateway copies into
each box at `/fleet/services/<name>`, its `bin` on the PATH:
`dirname(createRequire(import.meta.url).resolve('my-notes-box/package.json'))`.
It is copied as installed, never installed again, so it is built for linux
on the host's architecture; `commands` says what each of its commands does,
and `client`, if the package is the service's client, in place of the one
the gateway would make, how programs use it. `env` adds to the environment
of a box's every process.

## The server

`src/main.ts` (services/notes/src/main.ts): connect to the gateway, serve
the service, and wait to be stopped.

```ts
const fleet = await Fleet.connect({log});             // the gateway's address, $FLEET_SOCKET, or ~/.fleet/fleet.sock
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

`src/notes.test.ts` (services/notes/src/notes.test.ts): a gateway of the
test's own, `TestGateway` (docs/fleet/index.md), serves the service as its
server does, and a box made with it runs a program that imports its
client, as an agent's would.

```ts
const gateway = await TestGateway.open()
t.after(() => gateway.close())
await gateway.fleet.serve(notesService(new Notebooks()))
const box = await gateway.box({ services: ['notes'] })
assert.equal(await box.run("import { notes } from '@fleet/notes'; console.log((await notes.add({ text: 'hi' })).id)"), '1\n')
```

Its boxes are local ones, folders, whose programs run on this machine as
the test's user.

## Running it

With the gateway running, `fleet serve`, and the server, `my-notes`, a box
made with the service has its client:

```
$ fleet service list
$ fleet box create --service notes
$ fleet box sh <box>
# cat /fleet/README.md
```

## What to know

- **A service keeps its state where it chooses**: fleet gives it no place,
  the gateway's home being the gateway's own. fleet-notes, a demo, keeps
  its notebooks in memory.
- **A box's services are fixed when it is made**, each with its spec then:
  a schema changed reaches the boxes made after its server serves it, and
  a box made before calls the server with the client it has. Keep the
  schema compatible, as protobuf has it, `buf breaking` against the last
  release.
- **One server a name.** A second server of a name another serves is
  refused, `NAME_TAKEN`; a server under work serves to a gateway of its
  own: `fleet serve` with `$FLEET_HOME` a folder of its own, and the server
  with `$FLEET_SOCKET` its `fleet.sock`.
- **Connect and protobuf at any version since fleet's**, `^2.17.0` and
  `^2.3.0`, the service's own and fleet-sdk's alike; `@connectrpc/connect`
  and `@connectrpc/connect-node` at the same version.
