# fleet-gateway/caps

What a call of the gateway may do (docs/fleet-gateway/index.md): what its
principal holds, its **caps**, of what is its user's, and nothing more.
Each cap is a service's, one of the **classes** its spec declares, the
gateway's own services, `fleet` and `tau`, among them; the gateway checks
those of its own and a service's `call`, and tells a service what its caller
holds of the rest, which the service checks itself. Users are kept apart
first: no cap reaches into another user's boxes, or its private services; the
admin's `fleet:boxes.admin` lists its boxes, stops and removes them, its
`fleet:volumes.admin` lists its volumes and removes them, and no more.

## Provides

A **holder** is a user, as its clients call, or one of its boxes, as the
box's programs do (`caps/caps.ts`). A cap is named `<service>:<class>`, a
**singular** one, or `<service>:<class>/<param>`, an **instance** of a
**parameterized** class, such as `fleet:box/box-0123456789abcdef`, its param
any text without whitespace, `/` too; its service by its name as the
holder's user's names resolve, its own private service, else the public one
(docs/fleet-gateway/services/index.md), or, with none registered now, the
one registered last by it, its own private one, else the public one. A cap
is of the service its name resolved to as it was granted, whatever the name
resolves to after: of its name, its user for a private one, and its **id**,
which its server gives as it registers.

| Class | Declared by | Whom it is granted as made: admin, user, a box whose maker holds it | What it lets its holder do |
|---|---|---|---|
| `fleet:call` | the gateway | ✓ ✓ ✗ | Call the gateway's API, its models, and the box API and terminals of the boxes it manages; in a box, the fleet SDK and the command `fleet` (docs/fleet-gateway/fleet.md). |
| `fleet:box/<id>` | the gateway | to the line of the box's maker, as the box is made | Manage box `<id>`: get, list, watch, start, stop and remove it, call its API and terminals, and grant it caps and revoke them. |
| `fleet:volume/<id>` | the gateway | to the line of the volume's maker, as the volume is made | Get and list volume `<id>`, make boxes that mount it, and remove it, once none does (docs/fleet-gateway/volumes.md). |
| `fleet:boxes.admin` | the gateway | ✓ ✗ ✗ | List, stop and remove every user's boxes. |
| `fleet:volumes.admin` | the gateway | ✓ ✗ ✗ | List and remove every user's volumes. |
| `fleet:images.admin` | the gateway | ✓ ✗ ✗ | Check, admit and forget images. |
| `fleet:services.public` | the gateway | ✓ ✗ ✗ | Serve a public service. |
| `fleet:credentials.public` | the gateway | ✓ ✗ ✗ | Set and drop the public credentials (docs/fleet-gateway/models.md). |
| `fleet:users.admin` | the gateway | ✓ ✗ ✗ | List, add and remove users, make one the admin; list, make and remove any user's tokens; list, grant and revoke any user's caps, but the admin's; and read every user's usage of the models (docs/fleet-gateway/index.md#users). |
| `tau:call` | the gateway | ✓ ✓ ✓ | Call agents through the gateway's `tau`, those of the tau backends whose `call` it holds; in a box, tau's command and SDK (docs/fleet-gateway/tau.md). |
| `<service>:call` | every spec; the fleet SDK's `DEFAULT_CALL` unless its definition says another | ✓ ✓ ✓ by default | Call the service, at `/services/<name>/`; in a box, its client, its package and its commands. |
| `<service>:<class>` | the service's spec | as it says | What the service says, which it checks. |

What a holder holds is what was **granted** it, each grant written as it is
made, never worked out as it is asked:

- **A user**, as it is added, is granted each singular cap whose class
  grants its kind: the admin's, for the gateway's admin
  (docs/fleet-gateway/index.md#users), else a user's. A user that
  becomes the admin is granted the admin's; one that no longer is loses,
  with its boxes, each cap of a class that grants the admin and no user,
  and is granted a user's.
- **A box**, as it is made, is granted each singular cap whose class grants
  a box and which its **maker** holds then; then those its request grants,
  `grant`, each held by its maker and its caller; less those it revokes,
  `revoke`. Its maker is the box `CreateBoxRequest.maker` names, which its caller
  manages, else the calling box, for a box's program, else its user; its
  lineage, `Box.parent` first, is its maker and the maker's lineage. Its
  maker's **line**, the maker, the boxes it was made for, on up, and its
  user, is granted its `fleet:box/<id>`.
- **A class a service declares first** is granted, by its defaults, to each
  holder there is of the users it serves, as if each were made now, boxes
  in the order they were made. One declared again, as its server registers
  again, is granted no more, so what was revoked stays revoked; one its
  spec no longer declares, or declares of the other kind, is gone, its
  grants and instances with it. The gateway keeps every class declared, with
  its defaults, so a user added or a box made while its service is down is
  granted them too, held once the service is back: a cap counts only while
  its service is registered, and is granted and revoked whether it is or not.
- **A service of another id**, registered by a name another was, is another
  service: its classes are declared first, granted by their defaults, and it
  has none of the other's grants, nor its revokes. The other's are kept as
  they are, counting again once it is back. A server that gives no id serves
  the same service as every other by the name that gives none.
- **A service forgotten**, `Services.Forget`, is one the gateway has not
  known: what is kept of it, by its name, of every id, is dropped, its
  classes, its grants, whoever holds them, and its instances; registered
  again, its classes are declared first. A client forgets its own private
  service by the name, else the public one, holding `fleet:services.public`,
  and none that is registered now, whose server is there to declare it again.
- **An instance** is created by its service's server, granted to a holder's
  line, and destroyed by it, none holding it after; a box removed holds
  nothing, and its `fleet:box/<id>` is gone; a user removed holds nothing, and
  its instances and its private services are gone. A volume's
  `fleet:volume/<id>` goes with the volume. A cap is granted only a
  holder that is there.

Who changes what is held:

| Who | May |
|---|---|
| A box's manager, holding its `fleet:box/<id>`, its user among them | Grant it a cap the manager holds; revoke any of its; list what it holds. |
| A holder of `fleet:users.admin` | Grant a user a cap the holder holds; revoke any of a user's, but the admin's, whose caps go with being it; list what a user holds. |
| A service's server, a client of the user whose registration it is | Create and destroy the instances of the service it serves, its own private one by the name, else the public one it serves; grant and revoke that service's caps, of any holder of the users it serves, its own for a private service, every user's for a public one, an instance only to holders of the instance's user. |
| A user | List its own caps, and those of the boxes it manages. |
| No one | Change a user's caps but its services' servers, or the gateway, as above. |

A box's clients are worked out as it starts: those of the services whose
`call` it holds then, each as registered then, or last
(docs/fleet-gateway/services/index.md), so a `call` granted or revoked takes
effect at its next start, and a box made before a service first registers
has its client once it starts after; a service's environment comes only with
boxes made holding its `call` while it is registered, as it is the
container's. The gateway refuses a call of a service, `tau` among them, its
caller does not hold the `call` of, `permission_denied`, and a box it does not
manage, in its API and the caps', as one not known, `NO_BOX`. A
service is told what its caller
holds of it, each cap without its service's name, in `Caller.caps`, which the
fleet SDK's `holds(ctx, cap)` and `needCap(ctx, cap, what)` read; its server
creates an instance for its caller with `holderOf(ctx)`
(docs/fleet-gateway/services/index.md).

`fleet.gateway.v1.Caps`, on the gateway's API (packages/fleet-protocol/proto/fleet/gateway/v1/caps.proto):

| Method | What it does |
|---|---|
| `Caps.List { holder }` | The caps a holder holds, the caller's own, or a box's it manages, by name, each with what its class lets it do, and whether its service is registered now. |
| `Caps.Grant { holder, cap }`, `Caps.Revoke { holder, cap }` | A cap granted or revoked, as above. |
| `Caps.Create { cap, holder }`, `Caps.Destroy { cap }` | An instance created, granted to the holder's line, one there already granted to it too; or destroyed. |

```sh
fleet caps                                  # what one holds
fleet box create --grant fleet:call         # a box that drives the gateway
fleet box create --revoke notes:call        # a box without notes' client
fleet caps grant box-… notes:call           # notes' client from its next start
fleet caps --box box-…                      # what a box one manages holds
fleet service forget notes                  # notes, gone for good, and every cap of it
```

The caps are kept in the gateway's database, which is asked each time one is
checked (docs/fleet-gateway/index.md#the-database): each service declared, by
its name and id, and which was declared last by each name; its classes as
last declared; its caps, a singular class's one and each instance, with its
user; and each grant. `caps/caps.ts` is what a call may ask of them.
`caps/granting.ts` is what is granted as things are made or change, in the
transaction that makes the change. `caps/naming.ts` finds what a name is of.

## Design

- **A box is the model's.** Whatever runs in a box may be steered by a
  prompt, so a box holds what its maker meant it to, and a box made for a
  box no more than that box: a harness that makes a run's box names the box
  that submitted the run as its maker, so a run never holds more than its
  submitter (https://github.com/TauFleet/tau/blob/dev/docs/spec/protocol.md#a-runs-life).
  A user's own clients are no such risk, and within a user nothing else is
  refused.
- **Granted as made, not worked out as asked.** Each default applies at an
  event, a user added, a box made, a class declared, and is a grant from
  then on, as any other; so a server that registers again, as its tunnel
  comes back, undoes no revoke, and what a box holds is what is written,
  whatever its maker holds later.
- **Changed by what is written, used by what is registered.** Whether a cap
  may be passed on is whether it was granted, which a service being away does
  not change; so a default, a grant and a revoke all go by what is written,
  and only a call, which needs the service there, goes by what is registered.
- **A service is its name and its id.** A cap granted of a service that is
  away must be of that one, not of whatever takes its name next, and an
  instance, such as a run's, means something only to the server that keeps
  what it names. So a server's id is kept with what it keeps, and the same
  for as long as that is: one made anew at each start would undo every
  revoke at each. It is no secret and proves nothing, serving a name being
  its user's to do, or a holder's of `fleet:services.public`; no caller, box
  or client is told it.
- **Each cap is its service's.** A service declares its classes, its server
  creates its instances and grants them, and it checks them, told its
  caller's; the gateway checks its own alone, and every service's `call`.
  A run's caps are its tau backend's, `<backend>:run/<id>`, as its run's id
  says, not the gateway's `tau`'s, which carries calls on as from their
  caller (docs/fleet-gateway/tau.md).
- **One lineage.** A box made for a box is its child: its maker bounds what
  it is granted, manages it, and takes it along as it is removed, and a
  service is told it, `BoxCaller.parents`.
- **A line holds what is made under it.** An instance is granted to its
  holder's line, so a box's maker, on up, and its user hold what the box
  made, and keep it once the box is gone; a box manages the boxes made for
  it, and theirs, on down.
- **A grant is its granter's to judge.** A box's manager grants it what it
  holds, whatever the box's maker holds: it manages every box between. Only
  as a box is made is what it is granted bounded by its maker, which a
  harness makes it for.
- **Forgetting is a client's.** It drops what every holder holds of the
  service, the revokes with it, so it is not for a box, which a prompt may
  steer, whatever it holds.
- **The admin's caps are no box's by default.** What they change is every
  user's, the images, the public services, the public credentials and the
  users themselves, and a box may be steered by a prompt; so the admin
  grants one to a box that is to have it, `fleet box create --grant
  fleet:images.admin`.
- **`call` is a service's client.** Holding a service's `call` is calling
  it and having its client, so a box's clients are what it may call; by
  default every box holds every service's `call` but `fleet`'s, unless its
  maker revokes it.

## Not yet

- A harness says what its run's box holds by granting and revoking as it
  makes it; hooks of a harness's over a service's defaults wait.
- A service's environment is the container's, fixed when its box is made,
  so a `call` granted later brings no environment.
- What is held of a service that never registers again is kept until a
  client forgets it; nothing says one is gone for good.

## Built on

- The users and their admin (docs/fleet-gateway/index.md#users); the boxes'
  records, with their lineage (`boxes/records.ts`); the services registered
  now, and their specs, with their classes
  (docs/fleet-gateway/services/index.md).
