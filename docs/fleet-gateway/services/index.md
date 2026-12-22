# fleet/services

Services of the gateway (docs/fleet-gateway/index.md). A service is:

- **its schema**, protobuf services and their messages, with their
  comments, every file it imports with it, as the fleet SDK's
  `protoc-gen-fleet` gives it (docs/fleet-gateway/codegen.md);
- **its fleet server**, a process anywhere that can dial the gateway, which
  stages the service's spec and opens a tunnel to the gateway naming it,
  then serves the service's calls over that tunnel as any Connect server
  does, each told who calls, a box, with its labels, or a client, and the
  caps it holds of the service;
- **its classes of caps**, which its spec declares
  (docs/fleet-gateway/caps.md): `call`, calling it and having its client,
  which the gateway checks, and those it checks itself;
- **its client**, which the gateway makes from its schema
  (docs/fleet-gateway/codegen.md) and puts in each box holding its `call`,
  `@fleet/<name>`, whose methods call the service, and whose declarations
  say what each means; or, for a service adapted to its programs, its
  package, by the package's own name; or, for one whose client is
  another's, as the TAF runner's is tau's, none, its spec saying how
  programs use that one;
- and, if it has one, **its package**, a node package of its own, which
  each box holding its `call` gets in `/fleet/services/<name>`, its
  commands on the PATH.

How to write one, in a repository of its own:
docs/fleet-gateway/services/writing.md.

The gateway knows nothing of what a service does: it checks its spec,
makes its client, puts it in the boxes, and carries its calls, never
decoding them. A service that serves tau's API, `tau.v1.Agents` and
`tau.v1.Runs`, as its spec says, is a **tau backend** too, whose agents
the gateway's own service, `tau`, calls (docs/fleet-gateway/tau.md).

A service is served as its server's user (docs/fleet-gateway/index.md#users),
in one of two **modes**, which its spec says:

| | private, by default | public |
|---|---|---|
| Who serves it | any user | a holder of `fleet:services.public` (docs/fleet-gateway/caps.md) |
| Its name | its user's: each user serves a service by a name of its own, a `notes` of each | the gateway's: one server a name |
| Boxes that call it | its user's, holding its `call` | anyone's, holding its `call` |
| Clients that call it | its user | anyone |

Either is told who each call is from, the same in both modes: a box, its
id, its labels, its owner, the user that made it, and its lineage; or a
client, and the user whose token it said; and the caps the caller holds of
the service.

A name resolves for a user to its own private service, else the public
one: a box of a user's holding a service's `call` by a name has the client
of the user's own, if it serves one, else of the public one, as the name
resolved as the box was made, or was granted the `call`; and a call, a
box's as its owner's, or a client's, goes the same way, as the name
resolves then.

## Provides

A service registers with the fleet SDK's `serve` (docs/fleet/index.md), its
schema and routes those of its generated code:

```ts
import { Fleet, boxOf, holderOf, needCap } from '@sleepymug/fleet'
import { descriptors } from './gen/descriptors.ts'      // its schema, protoc-gen-fleet's
import { Notes } from './gen/notes/v1/notes_pb.ts'       // protoc-gen-es's

const fleet = await Fleet.connect()                      // $FLEET_ADDRESS, or ~/.fleet/fleet.sock, as its user
const registration = await fleet.serve({
  name: 'notes',                                         // its path, /services/notes/, and its client, @fleet/notes
  // id: 'b1946ac9',                                     // optional: which service by the name it is, kept with what it keeps; its caps are this id's
  description: 'A notebook of short notes for this box.',
  schema: descriptors(),
  services: [Notes],
  package: '/…/node_modules/some-box-package',           // optional: a package of its own, for its commands
  env: { NOTES_STYLE: 'terse' },                         // optional: for every process in a box made holding its call
  commands: { notes: 'Keeps a note: `notes <text>`.' },   // optional: what each command does, in a sentence, for the box README
  // client: '`notebook()` keeps …',                     // optional: how programs use its client, its package, or, without one, another's, for the box README
  // public: true,                                       // optional: reached from every box, told the user; fleet:services.public's to serve
  caps: {                                                // optional: its classes of caps, beside call, DEFAULT_CALL unless given
    tag: { description: 'Tagging notes.', defaults: { user: true, box: true } },
    notebook: { description: 'A notebook, by its id.', parameterized: true },
  },
  routes: router => router.service(Notes, {
    add: (req, ctx) => {
      if (req.tags.length > 0) needCap(ctx, 'tag', 'tagging a note')
      return notebooks.add(boxOf(ctx).id, req.text, req.tags)
    },
    tagged: (req, ctx) => ({ notes: notebooks.tagged(boxOf(ctx).id, req.tag) }),
  }),
})
await fleet.caps.create({ cap: 'notes:notebook/shop', holder: holderOf(ctx) })  // in a route: its caller's, and its line's
registration.close()                                     // or the client's end does it
```

What the gateway gives a box holding a service's `call`, and no more:

| What | Where in the box |
|---|---|
| its client, `@fleet/<name>`: `index.d.ts`, its methods and the plain objects they take and give, whole in one file; `index.js`; `README.md` | `/fleet/node_modules/@fleet/<name>` |
| or its package, as its client, a link | `/fleet/node_modules/<the package's name>` |
| what the clients import: `@sleepymug/fleet-service-client`, with what it depends on | `/fleet/node_modules` |
| its package, if it has one | `/fleet/services/<name>` |
| each of the package's commands, its `bin`, a link | `/fleet/bin/<command>`, first on every program's PATH |
| what the box has, and how a program uses it | `/fleet/README.md` |
| a folder for the box's programs, which the helper makes, and an install keeps | `/fleet/programs` |
| the one socket every service is reached on, the box's own, which the gateway serves, the box's programs' address of the gateway | `/run/fleet/box/fleet.sock`, `$FLEET_ADDRESS` |
| what its spec adds to the environment, for a box made holding its `call` | every process's environment |

A program below `/fleet`, such as `/fleet/programs/shop.mts`, imports the
clients as Node finds them, `import { notes } from '@fleet/notes'`, and
runs with `node`; one elsewhere links the clients into a `node_modules`
above it first. A shell calls a method that answers once
with its request as JSON:
`curl -s --unix-socket /run/fleet/box/fleet.sock -H 'content-type: application/json' -d '{"tag":"shop"}' http://fleet/services/notes/notes.v1.Notes/Tagged`.

## Design

- **Staging and the tunnel.** A server stages its spec, `Services.Stage`:
  its name, description, schema, the protobuf services it serves, its
  package's digest, its environment, its commands' sentences, for a
  service whose client is not made from its schema, how programs use it,
  and its classes of caps. The gateway checks it, a name of lowercase
  letters, digits and hyphens, but `tau` and `fleet`, the gateway's own, a
  schema whole, each service named in it, its classes, each once, a
  singular `call` among them, which the fleet SDK declares, and
  makes its client, unless the spec says how programs use another, keeping both under
  the spec's digest; the same spec staged again is the one kept, so
  staging is not registering. If
  the gateway lacks the package, the server uploads it, `Services.Upload`,
  checked to have its digest. Then the server opens its tunnel, a
  WebSocket at `/fleet/tunnel`, its subprotocol `fleet-tunnel`, naming the
  service, the spec, and the service's id, if its definition gives one, after which the WebSocket carries HTTP/2, the gateway the client and the
  server the server (docs/fleet-protocol/net.md). The service is registered
  for as long as the tunnel lasts, its classes of caps declared as it
  registers (docs/fleet-gateway/caps.md). The spec says what a service is
  now, its id which service it is, the same as its spec changes, so the id is
  not the spec's.
- **One server a name**, a private name one of each user's, and of no
  user's. A tunnel for a name another server serves now, as the same user,
  or a public one, is refused, `NAME_TAKEN`, which the fleet SDK does not
  wait out. A spec the gateway does not know, as after it lost its home, is
  refused, `UNKNOWN_SPEC`, or its package, `NO_PACKAGE`, which the fleet SDK
  stages and uploads again before it opens the tunnel again.
- **A tunnel lost is opened again**, after a pause, a tenth of a second at
  first, twice as long each time, up to two seconds, as when the gateway
  restarts; meanwhile the service's calls fail, `NO_SERVICE`.
- **A service away is kept**, its spec and its caps, since the gateway cannot
  tell a server that restarts from one gone for good; a client says which is,
  `Services.Forget`, `fleet service forget` (docs/fleet-gateway/caps.md).
- **The calls.** A box's programs call the service on the box's own
  socket, their address of the gateway, on which the gateway knows the box; the gateway
  carries a call on, at the service's path less its prefix,
  over the tunnel of the service the name resolves to for the box's owner,
  if the box holds its `call`, and says who calls in `fleet-caller-bin`, a
  `fleet.gateway.v1.Caller`, `from` one of: `box`, the box's `id`,
  `labels`, `owner` and `parents`, its lineage, nearest first, as the
  gateway knows them; or `client`, the `user` whose token it said; and
  `caps`, what the caller holds of the service, each without its name, as
  `call` or `notebook/shop`. The fleet SDK's `callerOf(ctx)`, `boxOf(ctx)`,
  `userOf(ctx)`, `holds(ctx, cap)`, `needCap(ctx, cap, what)` and
  `holderOf(ctx)` read it. The caller is said beside the call, never in it, so a
  service's schema is its own, the same in either mode, and what the
  gateway says no caller can say for it. A client of the gateway calls a
  service at `/services/<name>/` on the clients' socket, as the fleet SDK's
  `client(name, Service)` does.
- **A box's clients are its services' as it starts**: those of each service
  whose `call` it holds then, each as registered then, or, one not
  registered then, as it was registered last, so a box started after a
  server serves a new spec has the new spec's client, one started before
  calls with the client it has, and one started while a server is away keeps
  its client; a server keeps its schema
  compatible, as protobuf has it. A command is one service's in a box: the
  first's of those that have it, the gateway's own first, then the box's
  user's private ones, then the public ones, each by name.
- **A package that is its client** is linked in the box's `node_modules`
  by its name, as its `package.json` has it, which Node follows to the
  package, its dependencies in its own `node_modules`; a name in `@fleet`,
  in what the made clients import, or another such service's fails the tree
  of a box holding its `call`. The README gives its part as its spec says: its
  description, its package's name, and the sentence of how to use it.
- **A client that is another's**: a spec that says how programs use its
  client, and has no package, has none made, and its README part is its
  description and that sentence, as the TAF runner's names tau's, which a
  box holding the gateway's own `tau:call` has
  (docs/fleet-gateway/tau.md).
- **The threat model.** The model controls everything in a box, so a
  service checks what a box sends, and decides what it may do by the box
  the gateway says it is, its labels, the user, and the caps it holds of
  the service: fleet-notes gives each box a notebook of its own. A box
  holding a service's `call` (docs/fleet-gateway/caps.md) can call it.

## Built on

- The gateway's codegen, for the clients (docs/fleet-gateway/codegen.md);
  fleet-protocol's `pack`, for the packages and the trees, and its `net`,
  for the tunnels and the carrying of calls.
- The fleet SDK's `serve`, `callerOf`, `boxOf`, `userOf`, `holds`,
  `needCap` and `holderOf`, for a server (docs/fleet/index.md).
- The caps (docs/fleet-gateway/caps.md).
