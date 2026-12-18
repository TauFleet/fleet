# fleet-gateway/caps

What a call of the gateway may do (docs/fleet-gateway/index.md): what its
principal holds, its **capabilities**, and nothing more. A user holds what
every user does, what it is granted, and what it owns; a box, what its
maker granted it as it made it, and the boxes it made. Every check of the
gateway's is the one question, whether the caller holds what the call
needs (`caps/access.ts`); there are no roles, and no rule of a box's apart
from a user's.

## Provides

A capability is a string, `<kind>`, or `<kind>:<object>`, an object by its
name, or `*`, every one of its kind; it grants every operation on what it
names. The users' file, `fleet-gateway user add --grant`, the gateway's
API (`CreateBoxRequest.grants`, `Box.grants`), `fleet box create --grant`
and a box's README say them so (`caps/caps.ts`):

| Capability | What it lets its holder do |
|---|---|
| `box:<id>`, `box:*` | A box, and the boxes it made, on down: `Boxes.Get`, `List`, `Watch`, `Start`, `Stop`, `Remove`, the box API and `Box.Terminal`. |
| `boxes.create` | `Boxes.Create`. |
| `image:<name>`, `image:*` | An admitted image: listing it, `Images.List`, and making boxes of it. |
| `images.admin` | `Images.Check`, `Admit` and `Remove`. |
| `service:<name>`, `service:*` | A service, by its name: calling it, at `/services/<name>/`, making boxes with it, and listing it, `Services.List`. |
| `services.serve` | `Services.Stage`, `Upload`, and a server's tunnel, a service its user's own. |
| `services.public` | Serving a public service, beside `services.serve`. |
| `tau` | The gateway's own service `tau` (docs/fleet-gateway/tau.md): the agents of the tau backends among the services held. |
| `models` | `Models.List`, `Providers`, and calling models, at `/models/messages`, with the user's own credentials, else the public ones (docs/fleet-gateway/models.md). |
| `credentials` | `Models.Login` and `Logout` of the user's own credentials. |
| `credentials.public` | `Models.Login` and `Logout` of the public credentials. |

Who holds what:

| Holder | Holds |
|---|---|
| Every user | `boxes.create`, `image:*`, `services.serve`, `tau`, `models`, `credentials` (`EVERY_USER`, which `FleetGateway.open({ everyUser })` may say otherwise); the boxes it owns, those it made and those its boxes made; and every service its names resolve to, its own, else the public one. |
| An operator | Beside a user's, `OPERATOR`: `box:*`, `images.admin`, `services.public`, `credentials.public`, which `fleet-gateway init` grants the user it makes, and `fleet-gateway user add <user> --operator` grants another. |
| A user granted more | What the users' file grants it, `fleet-gateway user add <user> --grant <capability>`. |
| A box | What its maker granted it as it made it, `Box.grants`; and the boxes it made, and theirs, on down. Not itself, nor any other box of its owner's. |

A box made with no grants named is granted what its services bring, of what
its maker holds; and, either way, each service it has:

| A box made with | Is granted, of what its maker holds |
|---|---|
| `fleet`, the gateway's own (docs/fleet-gateway/fleet.md) | `boxes.create`, `image:*`, `models` |
| `tau`, the gateway's own | `tau`, and `service:<name>` of each tau backend its maker holds |
| any other service, `<name>` | `service:<name>`, named or not |

Of what its maker holds means a capability of every object of a kind its
maker holds only some of is granted as those: a box of a box granted
`image:default` alone, made with `fleet`, holds `image:default`, not
`image:*`. A capability named is granted only if its maker holds it, else
the box is refused, `permission_denied`, saying so.

```sh
fleet box create --service fleet                                  # boxes.create, image:*, models
fleet box create --service fleet --grant boxes.create --grant image:default
fleet box create --service fleet --grant boxes.create --grant image:* --grant box:box-0123456789abcdef
fleet-gateway user add alice --grant images.admin                 # alice admits images too
```

A call that needs what its principal does not hold is refused,
`permission_denied`, saying the capability; but a box it does not hold is
one not known, `NO_BOX`, and a service a box does not hold, `NO_SERVICE`, so
that none learns what it does not hold is there.

## Design

- **What is not held is not there.** A box acts for its owner, but holds
  only what its maker gave it, rather than holding all its owner does,
  less some rules: a kind of thing added later is held by no box until a
  maker grants it, never reached for want of a rule. The one check, does
  the caller hold it, stands for every rule a box had (docs/fleet-gateway/fleet.md),
  and for a user's role.
- **A maker grants what it holds.** A box's capabilities are a subset of
  its maker's, so a box a box makes never holds more than the box, on
  down; what a harness grants its run's box bounds all that box's agent
  makes. Granting is the one way a box comes to hold anything, and the
  box's maker its one grantor: nothing grants a box more once it is made.
- **Making is holding.** The maker of a box holds it, and the boxes made
  under it: a user owns its boxes, and a box holds the boxes it made, on
  down. A box granted `box:<id>` holds that box so, and every box made under
  it, made after too.
- **Each service granted by its name is pinned.** A box granted
  `service:<name>` calls the service its name resolved to for its maker as
  it was made, its owner's own or the public one, that one alone, so that
  a service registered later by the name takes none of its calls; granted
  `service:*`, it calls each as its owner's names resolve then.
- **The threat model.** The model controls everything in a box, and a
  prompt can steer it. A box holds no more than its maker meant for its
  task: its own boxes are its work, its owner's others are not, other
  runs' boxes among them, with their files; it sets no credential, which a
  box could replace with its own to read what the owner's calls send; it
  serves no service, as a service a box served by a name of its owner's
  would take the calls of the owner's boxes made after; and it calls
  models with its owner's credentials, which never enter the box. Each of
  these is a capability a box is not granted unless its maker means it to
  be, `credentials` and `services.serve` among them, which the box's socket
  takes no tunnel for besides.
- **An operator is a user granted more.** What an admin role did, every box,
  images, public services and public credentials, is four capabilities,
  granted in the users' file like any other: a user may be granted some
  of them alone, as `images.admin`, and an operator's box holds none of
  them unless granted it.
- **What a box holds, its programs are told.** Its README says each
  capability it holds, and how a box it makes is granted, so an agent
  knows what it may do from what enforces it.
- **The gateway knows its own objects alone.** What lies inside a service,
  a harness's runs or its registry, is the service's to scope: the gateway
  tells it who calls, a client's user, or a box, its owner and its lineage
  (`Caller`), and the service decides, as dsh-tau scopes a run's runs to
  the run, the boxes it made among them
  (https://github.com/TauFleet/dsh-tau/blob/dev/docs/dsh-tau/index.md).
  A registry, as dsh-taf's TAFs, or images a box builds, is its user's,
  which an application uses as it will, or builds its own access on.

## Not yet

- A capability grants every operation on its object: a box granted a box
  may remove it. Rights within one wait for a need.
- What a box holds is fixed as it is made: none is revoked from a box but
  by removing it, nor granted after.
- Capabilities are the gateway's alone, a box's by its socket: none is a
  token a box could hand to a service or another gateway.

## Built on

- The users' file (docs/fleet-gateway/index.md#users), whose `grants` are a
  user's, and the box records, whose `grants` are a box's.
