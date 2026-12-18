# fleet/fleet

The gateway's own service `fleet` (docs/fleet-gateway/index.md): the
gateway's API, for the programs of a box made with it, through the fleet
SDK and the `fleet` command, as a client of the gateway has them. It is the
gateway's second own service, beside `tau` (docs/fleet-gateway/tau.md), and
both come to a box as their clients do outside one: the package, its
command on the PATH, and its SDK to import, at the gateway's own versions,
each reaching the gateway at the address the box gives its programs. A box
has them only when it is made with them.

## Provides

The service `fleet`, a public service of the gateway's own, which no
server may serve, listed with the services. A box made with it has:

| What | Where in the box |
|---|---|
| the fleet SDK, `@sleepymug/fleet`, as installed beside the gateway, its client | `/fleet/services/fleet`, linked as `/fleet/node_modules/@sleepymug/fleet` |
| the command `fleet` (docs/fleet/cli/index.md) | `/fleet/bin/fleet` |
| the gateway's API, `fleet.gateway.v1`, its models, at `/models/messages`, and the box API of the boxes it reaches, at `/boxes/<id>/` | on the box's own socket, `/run/fleet/box/fleet.sock` |

Its programs connect as a client does, `Fleet.connect()`, or run `fleet`,
which find the gateway at `$FLEET_ADDRESS`, which the helper gives each,
the box's own socket, and say no token there: the box's socket says the
box. The gateway serves its calls as the **box's**: its principal is the
box, a user's, its owner's, which it acts for, as a user, never an admin,
within the box's reach:

| Of the gateway's API | From a box made with `fleet` |
|---|---|
| `Boxes.Create` | A box, owned by the box's owner, its **parent** the box, its services resolved as for the owner. |
| `Boxes.List`, `Get`, `Start`, `Stop`, `Remove`, `Watch`; the box API, `Box.Terminal` too | The boxes it made, and those they made, on down, alone; any other, the box itself too, is a box not known, `NO_BOX`. |
| `Images.List` | As a user's. `Check`, `Admit` and `Remove` are an admin's, so refused, `permission_denied`. |
| `Services.List`, `Stage`, `Upload` | As its owner's; but no box serves a service (below). |
| `Models.List`, `Providers`, `/models/messages` | As its owner's, its own credentials, else the public; a call's usage says the box. |
| `Models.Login`, `Logout` | Refused, `permission_denied`: a credential is its user's to set and drop, as a client. |

A box made without `fleet` reaches its services alone, as before; the rest
of its socket is refused, `NO_SERVICE`, saying it has no `fleet`.

```sh
fleet box create --service notes        # a box of the box's, its child
fleet box exec box-… -- ls /fleet
fleet models
```

```ts
import { Fleet } from '@sleepymug/fleet'

const fleet = await Fleet.connect()              // $FLEET_ADDRESS, the box's own socket, as the box
const child = await fleet.create({ services: ['notes'] })
await child.start()
console.log(await child.output(['ls', '/fleet']))
await child.remove()
```

## The gateway's own services

`tau` and `fleet` are the gateway's: each spec is the gateway's own,
staged as it first needs it, with its package, as installed beside the
gateway, staged for the boxes' platform, as the helper is: tau's,
`@sleepymug/tau`, for `tau`, and the fleet SDK's, `@sleepymug/fleet`, for
`fleet`. Each package is its service's client, so a box made with it has
the package and its commands as a client of the gateway has them, at the
versions the gateway runs:

| Service | Its package, its client | Its commands | Its environment | Its schema |
|---|---|---|---|---|
| `tau` | `@sleepymug/tau` | `tau` | `TAU_ADAPTOR=fleet`, so that `tau` and `defaultClient()` call agents through tau's fleet adaptor | tau's `Agents` and `Runs` |
| `fleet` | `@sleepymug/fleet` | `fleet`, `protoc-gen-fleet` | none | `fleet.gateway.v1`'s `Boxes`, `Images`, `Services` and `Models` |

What a command does and how a program uses the package, for the box's
README, are the package's own to say: tau's, `FLEET_BOX_CLIENT` of
`@sleepymug/tau/fleet`; the fleet SDK's, `BOX_CLIENT` of
`@sleepymug/fleet`. A server staging either name is refused.

## Design

- **A box's socket is its gateway's address.** A box's programs reach
  the gateway on the box's own socket, whatever they call, as a client
  reaches it at its address: `$FLEET_ADDRESS`, the box's
  `/run/fleet/box/fleet.sock`, with no token, since the socket says the
  box (docs/fleet-service-client/index.md). So `tau`, the fleet SDK, a made
  client and a package that is its service's client run in a box as they
  do outside one, unchanged.
- **What a box may do is the box's to be given**, as its services are: by
  its maker, as it makes it, naming `tau`, `fleet`, or neither. A harness
  gives its run's boxes what its runs need, and an agent may ask for
  more, as its harness lets it, such as dsh-taf's `backends` entry
  (https://github.com/TauFleet/dsh-tau/blob/dev/docs/dsh-taf/taf/index.md).
- **The threat model.** The model controls everything in a box, and a
  prompt can steer it, so a box acts for its owner within what it made:
  its own boxes are its work, its owner's others are not, other runs'
  boxes among them, with their files. It never acts as an admin, nor sets
  its owner's credentials, which a box could replace with its own to read
  what the owner's calls send. It serves no service: its socket takes no
  tunnel, as a service a box served by a name of its owner's would take the
  calls of the owner's boxes made after. It calls models with its owner's
  credentials, which never enter the box.
- **A box's boxes are its lineage.** A box made from a box keeps its
  parent and the parent's lineage, so that a box reaches all it made, on
  down, whatever was removed between; its owner reaches them as any box it
  owns, and `Box.parent` says whose each is. Removing a box removes the
  boxes it made, on down, first, since none else knows of them.
- **Versions are the gateway's.** Each package is the one installed beside
  the gateway, so the client in a box speaks the gateway's API, and tau's
  router's, as the gateway does; a box keeps the packages it was made
  with, as it keeps its services' specs.

## Built on

- The services' specs and the box's tree (docs/fleet-gateway/services/index.md),
  for the packages, their commands and the README.
- `@sleepymug/fleet`, the fleet SDK, and `@sleepymug/tau`, as installed
  beside the gateway; fleet-protocol's `pack`, which stages them.
