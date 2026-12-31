# fleet-gateway/volumes

The gateway's volumes (docs/fleet-gateway/index.md): each a folder that the box
backend keeps, which boxes mount. A volume outlives the boxes that mount it, and
several may mount one, so that files are kept after a box, or shared between
boxes.

## Provides

`fleet.gateway.v1.Volumes`, on the gateway's API
(packages/fleet-protocol/proto/fleet/gateway/v1/volumes.proto):

| Method | What it does |
|---|---|
| `Volumes.Create { name }` | Make a volume, empty, its caller's user's, called `name`, if it is given one, and give it back: its id, `vol-` and 16 hex digits, its name, its owner, and the boxes that mount it. |
| `Volumes.List { all }`, `Volumes.Get { volume }` | Every volume its caller holds, oldest first, or, `all`, every user's, for a holder of `fleet:volumes.admin`; one volume. |
| `Volumes.Remove { volume }` | Remove a volume, with what is in it; refused, `VOLUME_IN_USE`, while a box there is mounts it. A holder of `fleet:volumes.admin` removes any user's. |

A box is made with its mounts, `CreateBoxRequest.mounts`, each `{ volume, path,
read_only }`: a volume, by its id or its name, at an absolute path of its own in the box,
which the box reads and writes, or, `read_only`, reads alone. `Box.mounts` says
them, and so does the box's README, for its agents.

```sh
fleet volume create data                        # prints its id
fleet box create --mount data:/data             # reads and writes it
fleet box create --mount data:/data:ro          # reads it alone
fleet volume list                               # with the boxes that mount each
fleet volume rm data                            # once those boxes are removed
```

**What it is called.** A volume may be given a name as it is made: letters,
digits, `_`, `.` and `-`, a letter or a digit first, and not of the form of an
id. No other volume of its user's has it, `NAME_TAKEN`, until the volume is
removed. Wherever a call takes a volume, it takes its id, or, of the caller's
user's, its name; what the gateway says of a mount, and the volume's cap, have
its id. Another user's is known by its id alone, as to a holder of
`fleet:volumes.admin`.

**Filling one.** A volume is filled from a box that mounts it, as by the fleet
SDK (docs/fleet/index.md), removed after:

```ts
const box = await fleet.create({ mounts: [{ volume: 'data', path: '/data' }] })
await box.start()
await box.putPath('./site', '/data')
await box.remove()
```

**When a volume is removed.** Only when asked, and only while no box there is
mounts it: a box counts from when it begins to be made until it is removed,
whether it was ever started, runs, is stopped, or is `GONE`, its container
removed by other means. Removing a box, or the box it was made for, leaves the
volumes it mounts. A user is not removed while it owns a volume.

**Who may.** Holding a volume's cap, `fleet:volume/<id>`, is getting and
listing it, making boxes that mount it, and removing it; for anyone else it is
one not known, `NO_VOLUME`. The cap is granted, as the volume is made, to its
maker's line (docs/fleet-gateway/caps.md): the calling box, if a box makes it,
the boxes that one was made for, on up, and the user. No other box has it by
default, neither one made after nor one that mounts the volume, which reads and
writes what is in it all the same. A box is made with a mount by who holds the
volume, for a maker that holds it too, as a cap is granted it.

## Design

- **A mount is as old as its box.** Docker mounts as a container is made, so a
  box's mounts are fixed as it is made, as its image and environment are.
- **What is mounted is what is recorded** (`volumes/volumes.ts`). A box's mounts
  are written with its record, before its container is made, and go with the
  record, after the container has. So the database says whether a volume may be
  removed, whatever state its boxes are in, and it refuses to delete one that a
  box mounts. Docker itself refuses too, while any container of its has the
  volume, running or not.
- **Removing a volume and making a box do not cross.** Once a volume is being
  removed, no box is made with it. A box that is recorded first is seen, and the
  volume stays.
- **The record comes first.** A volume is recorded, and its cap granted, before
  the backend makes it; the backend removes it before its record goes. A gateway
  that dies on the way leaves a record, whose volume is removed again, and never
  a volume that no record knows.
- **A name is the gateway's alone.** It is kept in the database, whose index
  holds it to one volume of a user's, and made the volume's id before the
  backend is asked anything, so a driver knows volumes by their ids alone.
- **The boxes' backend keeps them** (`volumes/driver.ts`), since its containers
  mount them: a `BoxDriver` has a `VolumeDriver`, which makes a volume, removes
  it, and says whether it is there. `DockerVolumes` has Docker's own, each named
  by its id, labelled `fleet.volume`. `LocalVolumes` has
  a folder for each in the home, `local-volumes/<id>`, linked at its path in the
  box's folder; nothing keeps a local box from writing to one it is to read
  alone, as nothing isolates it.
- **A volume starts empty.** Docker would copy what the image has at a mount's
  path into an empty volume, so what is in it would hang on which box came
  first; it is told not to.
- **A volume gone is said, not made again.** Docker makes a volume that a new
  container names and it lacks, empty. So the gateway asks whether each is there
  before it makes a box's container, and refuses the box if one is not.
- **A path is one field to Docker.** `docker create --mount` takes options
  between commas, the last of a name winning, so a path with a comma could turn
  a volume into a folder of the host's. The path is quoted (`volumes/docker.ts`).

## Not yet

- A box there is cannot mount another volume, or let one go: Docker has no way
  to, but to make the container again.
- A volume's name is given as it is made, and not changed after.
- The command `fleet` copies nothing into a volume, or out of one.
- One user's volume is not shared with another's boxes, since no cap reaches
  another user's things (docs/fleet-gateway/caps.md).
- `fleet:volume/<id>` is all or nothing: a box granted it may remove the volume,
  not only mount it.
- Nothing bounds what a volume holds, nor removes one its maker forgets.

## Built on

- The caps (docs/fleet-gateway/caps.md), the box driver, and the database
  (docs/fleet-gateway/index.md).
