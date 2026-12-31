# fleet

The fleet SDK, `@sleepymug/fleet`, the gateway's client: what a harness
uses of the gateway's boxes, their lives and their API, and of its models,
the credentials it calls them with and where a pi-ai client calls them
(docs/fleet-gateway/models.md); what a fleet server
serves its service to the gateway with; who calls a service, and the caps it
holds of it, as the gateway says (docs/fleet-gateway/caps.md); and the
command `fleet`, built on it, which shows and drives the gateway's boxes,
caps, images, services, models and users
(docs/fleet/cli/index.md). It holds one HTTP/2 connection to the gateway's
clients' socket, dialed again as a call needs it once it is lost, which
carries every call the client makes; a service it serves goes over a tunnel
of its own.

## Provides

```ts
import { Fleet } from '@sleepymug/fleet'

const fleet = await Fleet.connect()                       // the gateway's address and its token: $FLEET_ADDRESS and $FLEET_TOKEN, or the config file's
const box = await fleet.create({ labels: { who: 'me' }, grant: ['fleet:call'] })  // made stopped, with its default caps, and fleet:call
await box.start()                                        // it runs until it is stopped
await box.output(['ls', '/fleet'])                        // what it wrote to stdout
for await (const { response } of box.api.spawn(requests())) { /* started, stdout, stderr, exit */ }
await box.putPath('/here/work', '/work')                 // a folder's contents into the box
await box.stop()
await fleet.close()                                      // what the client held, the gateway lets go
```

`Fleet`:

| Member | What it does |
|---|---|
| `Fleet.connect({ address?, token?, log? })` | Connect to the gateway at its address, or at `address`, a socket's path or a URL, `http://host:port` or `https://host:port`, which must answer now, else `FleetUnreachable`; saying `token`, a user's, on every call and tunnel, or the token said with its address, none with `address` given ([Design](#design)); a refusal is the gateway's `ConnectError`, as `unauthenticated` for a token the gateway knows no user by; `log` is told what goes wrong outside a call, as a tunnel lost. |
| `boxes`, `volumes`, `images`, `services`, `caps`, `users`, `sessions` | The gateway's own API, `fleet.gateway.v1.Boxes`, `Volumes`, `Images`, `Services`, `Caps`, `Users` and `Sessions`, as Connect clients: `volumes.create`, `list`, `get` and `remove` (docs/fleet-gateway/volumes.md); `caps.list`, `grant`, `revoke`, `create` and `destroy` (docs/fleet-gateway/caps.md); `services.forget`, a service that will not be back; `users.list`, `add`, `remove` and `setAdmin`, and `listTokens`, `createToken` and `removeToken`, the caller's own user's unless `user` names another (docs/fleet-gateway/index.md#users); `sessions.whoAmI`, and `setPassword`, the client's own user's (docs/fleet-gateway/index.md#sessions). |
| `models` | The gateway's models, a `FleetModels` ([Models](#models)). |
| `create(spec)` | `Boxes.Create`: a box, stopped, for `spec.maker`, a box the client manages, else the client's box or user, with its default caps, those `spec.grant` names, less `spec.revoke`, the volumes `spec.mounts` names, each `{ volume, path, readOnly? }`, mounted in it, as a `FleetBox`. |
| `list(labels?)`, `imageList()`, `serviceList()` | `Boxes.List`, `Images.List` and `Services.List`. |
| `box(id)` | A `FleetBox`, to ask of. |
| `client(name, Service)` | A service's client, which calls it through the gateway as a client. |
| `serve(definition)` | Serve a service to the gateway (docs/fleet-gateway/services/index.md), a tau backend if it serves tau's API (docs/fleet-gateway/tau.md), and settle once it is registered, its `Registration`, `{ spec, close() }`. |
| `close()` | Close the client: its services' tunnels, its watches, and its connection. |

`FleetBox`:

| Member | What it does |
|---|---|
| `api` | The box's API, `fleet.box.v1.Box`, of the box started; a call of one that is not fails, `NOT_STARTED`, and starts nothing. |
| `info()` | The box, with its state. |
| `start()`, `stop()`, `remove()` | Its life: started, it runs until it is stopped. |
| `watch(listener)` | Follow its state: `listener` is told it now, at each change, and `removed` once it is gone, until the returned stop. |
| `exec(argv, { cwd?, env?, stdin? })`, `output(argv, …)` | Run a program to its end: how it ended and what it wrote; or what it wrote to stdout, an exit other than 0 failing with its stderr. |
| `put(archive, to)`, `putPath(from, to)` | A tar archive, or a folder's contents or a file on this machine, into a folder of the box. |
| `get(from)`, `getPath(from, to)`, `getFile(from, to)` | A folder of the box, or a file, as a tar archive, or into a folder or a file here, a folder by the system's `tar`: what it does through a symlink `to` already has is left unsaid, so a folder of one's own is the place to get into (docs/fleet-protocol/pack.md). |

### Models

`fleet.models`, a `FleetModels`, the gateway's models
(docs/fleet-gateway/models.md), with no part of pi-ai in it:

| Member | What it does |
|---|---|
| `list({ signal }?)` | `Models.List`: the models the caller can use now, each `{ id, description }`, its id, `<provider>/<model>`, and pi-ai's description of it, its `Model`, as an object; `signal` gives the call up. |
| `providers()` | `Models.Providers`: every provider, `{ name, title, auth, credential }`, its ways of having a credential, each `{ method, name, loginLabel?, login }`, `method` `'api_key'` or `'oauth'`, and whose credential the caller's calls of it use, `'own'`, `'public'` or `'none'`. |
| `login(provider, method, interaction, { public? })` | `Models.Login`: pi-ai's login of `provider`, by `method`, `'api_key'` or `'oauth'`, run by the gateway, `interaction` shaped as pi-ai's `AuthInteraction`, `{ prompt, notify, signal? }`, so that a pi-ai caller passes its own: told each event, asked each prompt, a prompt withdrawn aborting its `signal`, and `signal` cancelling the login; it settles with the credential stored, `{ provider, method, public }`, the caller's own, or, `public`, the public one, a holder's of `fleet:credentials.public` to set; a prompt the interaction fails fails the login with its error. |
| `logout(provider, { public? })` | `Models.Logout`: drop the caller's own credential, or the public one. |
| `usage({ since?, all? })` | `Models.Usage`: what was used from the date `since` on, or ever, each `{ day, user, model, attempts, failed, input, output, cacheRead, cacheWrite, cost }`, the client's own user's, or, `all`, every user's. |
| `endpoint` | Where a pi-ai pi-messages client calls a model, `{ baseUrl, apiKey, fetch }`: `baseUrl`, the gateway's origin and `/models`, its models' `baseUrl`; `apiKey`, the client's token, or, for one without, as in a box, `none`, since pi-ai says a key on every call; and `fetch`, a WHATWG fetch that reaches the gateway at its address, a socket or a TCP port, plain or TLS, over the client's own connection, its response's body streaming as it comes, and aborting its signal cancelling it. A model's id is the gateway's, `<provider>/<model>`; the header `fleet-run` names the run a call is for. |
| `api` | `fleet.gateway.v1.Models`, as a Connect client. |

```ts
import { stream } from '@earendil-works/pi-ai/api/pi-messages'

const { baseUrl, apiKey, fetch } = fleet.models.endpoint
const model = { id: 'anthropic/claude-sonnet-4-5', api: 'pi-messages', provider: 'fleet', baseUrl, /* … */ }
const response = await stream(model, context, { apiKey, fetch, headers: { 'fleet-run': 'taf/run-1' } }).result()
```

A server reads who calls with `callerOf(ctx)`, a `fleet.gateway.v1.Caller`, a
box, or a client, and the caps it holds of the service, `caps`; `boxOf(ctx)`,
the box's `{ id, labels, owner }`, a call from elsewhere refused;
`userOf(ctx)`, the id of the user every call is of, the box's owner, or the
client's user; `holds(ctx, cap)` and `needCap(ctx, cap, what)`, whether the
caller holds a cap of the service's, `<class>` or `<class>/<param>`, and a
refusal, `permission_denied`, unless it does; and `holderOf(ctx)`, the caller
as a `Holder`, which `fleet.caps.create` grants an instance to
(docs/fleet-gateway/services/index.md). A definition's `caps` declares its
classes of caps beside `call`, `DEFAULT_CALL` unless given, a
`CapClassDefinition` each, and its `id` which service by its name it is, whose
caps they are (docs/fleet-gateway/caps.md).
`BOX_CLIENT` says, for the README of a box holding the gateway's own
`fleet:call` (docs/fleet-gateway/fleet.md), what the package's commands
do and how a program in the box uses it: its `commands`, each a sentence
by its name, and `client`, which the gateway gives as the service's spec
does a package that is its client's (docs/fleet-gateway/services/index.md).
The gateway's own service's name, `FLEET_TAU_SERVICE`, of
`@sleepymug/tau/fleet`, and tau's API, `TAU_API`, with
`isTauBackend(services)`, whether a service is a tau backend, of
`@sleepymug/tau/rpc`, are tau's (https://github.com/TauFleet/tau/blob/dev/docs/spec/rpc.md), not the SDK's.
The gateway's failures are `ConnectError`s, whose reason `reasonOf(error)`
gives, a `Reason`: `NO_BOX`, `BOX_GONE`, `NOT_STARTED`, `NO_SERVICE`,
`UNKNOWN_SPEC`, `NO_PACKAGE`, `NAME_TAKEN`, `NO_IMAGE` or `NOT_COMPATIBLE`,
an image's refusal, whose compatibility check's report `reportOf(error)`
gives, a `CheckImageResponse`.

The command `protoc-gen-fleet`, a plugin of buf's and protoc's
(`src/plugin.ts`), makes the schema `serve` takes: a service's
`buf generate` runs it beside protoc-gen-es, and it writes `descriptors.ts`,
whose `descriptors()` gives the schema as a FileDescriptorSet with its
comments and every file it imports, each before what imports it, which
protoc-gen-es's code embeds without its comments. It takes no options.

```yaml
# buf.gen.yaml
version: v2
clean: true
plugins:
  - local: protoc-gen-es
    out: src/gen
    opt: [target=ts, import_extension=ts]
  - local: protoc-gen-fleet
    out: src/gen
```

## Design

- **The gateway's address is all a client knows of it**, with the token it
  says there, a user's, which every call says, on the socket and over TCP
  alike (docs/fleet-gateway/index.md#users); in a box, the box's own
  socket, which says the box, and no token, so that a program runs in a box
  holding the gateway's own `fleet:call` as it does outside one
  (docs/fleet-gateway/fleet.md). The two come as one, so that a
  token goes to the address it was given with alone
  (fleet-service-client's `gatewayAddress`): `$FLEET_ADDRESS`, a socket's
  path, or a URL, `http://host:port` or `https://host:port`, the TCP port a
  gateway serves with `--listen`, with `$FLEET_TOKEN`, or none, the config
  file unread, as the helper names the box's own socket for every program
  in a box; else, in a box, its own socket, `/run/fleet/box/fleet.sock`,
  with no token; else the client's config file's `address`, YAML, which
  `fleet login` writes (docs/fleet/cli/index.md),
  `$FLEET_CONFIG`, or `fleet/config.yaml` in `$XDG_CONFIG_HOME`, or
  `~/.config`, a socket's path there relative to the file, or
  `~/.fleet/fleet.sock`, where a gateway in its default home serves, with
  `$FLEET_TOKEN`, in place of the file's `token`, or the file's, the file
  then its owner's alone, mode 0600, or it fails. An address given
  `Fleet.connect`, or the environment given `serviceTransport`, says its
  token with it, or none.
  Its home, where it keeps its things, is the gateway's own
  (docs/fleet-gateway/index.md), so no client, nor a service's server,
  reads or names it: a gateway in another home is reached by its address.
  A gateway's certificate is checked as Node checks one: a CA of its own is
  trusted with `$NODE_EXTRA_CA_CERTS`.
- **One connection** carries every call, many at once, from one process;
  connect-node's session manager dials it again as a call needs it, after
  the gateway restarts. A call asked while no gateway answers fails.
- **A watch is a call**: followed while it lasts. One lost with the
  connection is taken again, after a pause, a tenth of a second at first,
  twice as long each time, up to two seconds, its listener told the state
  then; one whose box is gone is not.
- **A service served** is staged, its package staged as installed here
  (docs/fleet-protocol/pack.md) and uploaded if the gateway lacks it, and its
  tunnel kept open, opened again once lost, the spec staged again if the
  gateway no longer knows it (docs/fleet-gateway/services/index.md).
- **Connect and protobuf are its user's**: `@bufbuild/protobuf`,
  `@connectrpc/connect` and `@connectrpc/connect-node` are its peers, at
  any version of theirs since those it is made with, so that a server's
  generated code, its routes and the fleet SDK share one of each, as the
  `ConnectRouter` its routes are given. fleet-protocol and the gateway's
  package take them as peers too, so that one install holds one of each.

## Built on

- `@sleepymug/fleet-protocol`, for the API and the wire, its `net`, for the
  connection and the tunnels, and its `pack`, for packages and trees.
- `@sleepymug/fleet-service-client`, its `address`, for the gateway's address
  and token.
- `@connectrpc/connect` and `@connectrpc/connect-node`, as peers.
