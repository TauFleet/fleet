# fleet/services

Services of the gateway (docs/fleet-gateway/index.md). A service is:

- **its schema**, protobuf services and their messages, with their
  comments, every file it imports with it, as the fleet SDK's
  `protoc-gen-fleet` gives it (docs/fleet-gateway/codegen.md);
- **its fleet server**, a process anywhere that can dial the gateway, which
  stages the service's spec and opens a tunnel to the gateway naming it,
  then serves the service's calls over that tunnel as any Connect server
  does, each told who calls: a box, with its labels, or a client;
- **its client**, which the gateway makes from its schema
  (docs/fleet-gateway/codegen.md) and puts in each box made with the service,
  `@fleet/<name>`, whose methods call the service, and whose declarations
  say what each means; or, for a service adapted to its programs, its
  package, by the package's own name; or, for one whose client is
  another's, as the TAF runner's is tau's, none, its spec saying how
  programs use that one;
- and, if it has one, **its package**, a node package of its own, which
  each box made with the service gets in `/fleet/services/<name>`, its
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
| Who serves it | any user, holding `services.serve` | an operator, holding `services.public` too |
| Its name | its user's: each user serves a service by a name of its own, a `notes` of each | the gateway's: one server a name |
| Boxes made with it | its user's | anyone's |
| Clients that call it | its user | anyone |

A box calls the services it holds alone (docs/fleet-gateway/caps.md). Either
is told who each call is from, the same in both modes: a box, its id, its
labels, its owner, the user that made it, and its lineage, the boxes it was
made under; or a client, and the user whose token it said.

A name resolves for a user to its own private service, else the public
one: a box made by a user with a service by a name has the user's own, if it serves one, else the public one, and a client's call goes the same way. A
box keeps the one it was made with: its calls go to that one alone, never
to another of the name, so a box made with the public one keeps it once its
user serves its own, and one made with its user's own fails its calls,
`NO_SERVICE`, while that one's server is away, as any service gone does.

## Provides

A service registers with the fleet SDK's `serve` (docs/fleet/index.md), its
schema and routes those of its generated code:

```ts
import { Fleet, boxOf } from '@sleepymug/fleet'
import { descriptors } from './gen/descriptors.ts'      // its schema, protoc-gen-fleet's
import { Notes } from './gen/notes/v1/notes_pb.ts'       // protoc-gen-es's

const fleet = await Fleet.connect()                      // $FLEET_ADDRESS, or ~/.fleet/fleet.sock, as its user
const registration = await fleet.serve({
  name: 'notes',                                         // its path, /services/notes/, and its client, @fleet/notes
  description: 'A notebook of short notes for this box.',
  schema: descriptors(),
  services: [Notes],
  package: '/…/node_modules/some-box-package',           // optional: a package of its own, for its commands
  env: { NOTES_STYLE: 'terse' },                         // optional: for every process in a box made with it
  commands: { notes: 'Keeps a note: `notes <text>`.' },   // optional: what each command does, in a sentence, for the box README
  // client: '`notebook()` keeps …',                     // optional: how programs use its client, its package, or, without one, another's, for the box README
  // public: true,                                       // optional: held by every user, told the user; an operator's to serve
  routes: router => router.service(Notes, {
    add: (req, ctx) => notebooks.add(boxOf(ctx).id, req.text, req.tags),
    tagged: (req, ctx) => ({ notes: notebooks.tagged(boxOf(ctx).id, req.tag) }),
  }),
})
registration.close()                                     // or the client's end does it
```

What the gateway gives a box made with a service, and no more:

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
| what its spec adds to the environment | every process's environment |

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
  service whose client is not made from its schema, how programs use it. The
  gateway checks it, a name of lowercase letters, digits and hyphens, but
  `tau` and `fleet`, the gateway's own, a schema whole, each service named
  in it, and
  makes its client, unless the spec says how programs use another, keeping both under
  the spec's digest; the same spec staged again is the one kept, so
  staging is not registering. If
  the gateway lacks the package, the server uploads it, `Services.Upload`,
  checked to have its digest. Then the server opens its tunnel, a
  WebSocket at `/fleet/tunnel`, its subprotocol `fleet-tunnel`, naming the
  service and the spec, after which the WebSocket carries HTTP/2, the gateway the client and the
  server the server (docs/fleet-protocol/net.md). The service is registered
  for as long as the tunnel lasts.
- **One server a name**, a private name one of each user's, and of no
  user's. A tunnel for a name another server serves now, as the same user,
  or a public one, is refused, `NAME_TAKEN`, which the fleet SDK does not
  wait out. A spec the gateway does not know, as after it lost its home, is
  refused, `UNKNOWN_SPEC`, or its package, `NO_PACKAGE`, which the fleet SDK
  stages and uploads again before it opens the tunnel again.
- **A tunnel lost is opened again**, after a pause, a tenth of a second at
  first, twice as long each time, up to two seconds, as when the gateway
  restarts; meanwhile the service's calls fail, `NO_SERVICE`.
- **The calls.** A box's programs call the service on the box's own
  socket, their address of the gateway, on which the gateway knows the box; the gateway
  carries a call on, at the service's path less its prefix,
  over the service's tunnel, if the box holds the service, and
  says who calls in `fleet-caller-bin`, a `fleet.gateway.v1.Caller`, `from`
  one of: `box`, the box's `id`, `labels`, `owner` and `parents`, its
  lineage, nearest first, as the gateway knows them; or `client`, the
  `user` whose token it said. The fleet SDK's
  `callerOf(ctx)`, `boxOf(ctx)` and `userOf(ctx)` read it. The caller is said beside the call, never in it, so a
  service's schema is its own, the same in either mode, and what the
  gateway says no caller can say for it. A client of the gateway calls a
  service at `/services/<name>/` on the clients' socket, as the fleet SDK's
  `client(name, Service)` does.
- **A box's services are fixed when it is made**, each with its spec as it
  was then; its client is that spec's, whichever spec the service's server
  serves since, so a server keeps its schema compatible, as protobuf has
  it, while boxes made with an older one run.
- **A package that is its client** is linked in the box's `node_modules`
  by its name, as its `package.json` has it, which Node follows to the
  package, its dependencies in its own `node_modules`; a name in `@fleet`,
  in what the made clients import, or another such service's fails the tree
  of a box made with it. The README gives its part as its spec says: its
  description, its package's name, and the sentence of how to use it.
- **A client that is another's**: a spec that says how programs use its
  client, and has no package, has none made, and its README part is its
  description and that sentence, as the TAF runner's names tau's, which a
  box made with the gateway's own `tau` has
  (docs/fleet-gateway/tau.md).
- **The threat model.** The model controls everything in a box, so a
  service checks what a box sends, and decides what it may do by the box
  the gateway says it is, its labels, and the user:
  fleet-notes gives each box a notebook of its own. Every box made with a
  service can call it.

## Built on

- The gateway's codegen, for the clients (docs/fleet-gateway/codegen.md);
  fleet-protocol's `pack`, for the packages and the trees, and its `net`,
  for the tunnels and the carrying of calls.
- The fleet SDK's `serve`, `callerOf`, `boxOf` and `userOf`, for a server
  (docs/fleet/index.md).
