# fleet-box/helper

The helper is fleet's process in a box, which the gateway copies into the
box at `/opt/fleet` as it makes it, and the box's image's own Node runs,
24 or later, as its package's `engines` says: each box's command, or the
arguments of its image's entrypoint, which runs it, as the gateway's
compatibility check finds an image's does. It dials the
gateway (docs/fleet-gateway/index.md) on the socket the box mounts, opens a tunnel
naming its box, and serves the box's API over it, which the gateway carries
to it from its clients. The box's programs reach the gateway, its services
among what they call, on the box's own socket, the gateway's, never
through the helper. It ends what it
started as the box stops.

## Provides

- `@sleepymug/fleet-box/helper`: `startHelper({ gateway, box, layout?, env?,
  log? })`, a helper put together from what it is given, which settles once
  its tunnel first opens, and gives back what closes it; for a gateway that
  runs one outside a box, as fleet's local driver and a test do, its layout
  rooted elsewhere.
- `lib/helper/main.js`, the helper's process, the box's command: the
  gateway's socket in `$FLEET_GATEWAY`, the box's token in
  `$FLEET_BOX_TOKEN`, which it says as `authorization: Bearer <token>` on its
  tunnel and on each call it carries, and, outside a container, a root in
  `$FLEET_BOX_ROOT`. Given `$FLEET_HELPER_CHECK`, as in the gateway's
  compatibility check, it dials nothing: it prints one line,
  `fleet-helper-check` and the JSON of what it runs as, its uid, and
  whether it was given `$FLEET_GATEWAY` and `$FLEET_BOX_TOKEN`, and exits.

What it serves over its tunnel, fleet.box.v1 (fleet-protocol's box), all of
`Box` but `Box.Terminal`, which the gateway serves through the box's driver
(docs/fleet-gateway/index.md):

| Method | What it does |
|---|---|
| `Box.Exec` | Run a program to its end, without a shell, and answer how it ended, its exit code or the signal that ended it, and all it wrote. A program that cannot run is an error. |
| `Box.Spawn`, both ways a stream | Run a program in a process group of its own: the first request what to run, those after it its input, its input's end, or a signal for its group; the responses its pid, what it writes, and, last, how it ended, once it exited and its output ended, or its grace period after the exit. Cancelling the call ends its group, SIGTERM, then SIGKILL after the grace period. |
| `Box.Which` | Where a program is: an absolute path that is an executable file, or a bare name on the box's PATH, the services' commands first; empty when it is not there. |
| `Box.Stat`, `ListDir`, `ReadFile`, `WriteFile`, `MakeDir`, `Remove`, `Rename` | The box's files, every path absolute: what is at a path, nothing if nothing is, with its version, a token that changes whenever it does; a folder's entries; a file's bytes, or a range, as a stream; a file written from a stream, made with its folders if asked, exclusive or appended, one replaced written beside it and put in its place whole, through its symlinks, keeping its permission bits, and, given a version, only if the file is still at it, else aborted; folders made; things removed and moved. A failure's code is its errno's: not found, already there, permission denied, and so on. |
| `Box.Resolve`, `Box.Watch` | Where a path leads, every symlink followed, a `..` after one taken from where it leads, or, for a path to nothing, its nearest folder that is there and the rest; and a watch of a file or a folder, ready first, then each change, until the call is cancelled, a file watched through its folder so that one replaced stays watched. |
| `Box.Put`, `Box.Get` | Trees, by the image's `tar`: a tar archive unpacked into a folder, never through a symlink the archive makes, what it does through one the box's folders have left unsaid, what is there and not in it kept; a folder's contents, or a file under its own name, as one. |
| `Provision.Install` | A tree installed at `/fleet` in place of the one there, each of its places, `README.md`, `bin`, `services` and `node_modules`, replaced, and whatever else is in `/fleet`, as the box's programs, kept, `/fleet/programs` made if it is not there. The gateway alone asks it, and keeps which tree the box holds. |

## Design

- **It dials; nothing dials it.** The tunnel is a WebSocket at the gateway's
  `/fleet/tunnel`, saying the box's id and the helper's protocol, after
  which the gateway calls the helper over it (docs/fleet-protocol/net.md).
  The helper opens it again whenever it closes, after a pause, a tenth of a
  second at first, up to two seconds, as when the gateway restarts, so a box
  outlives its gateway.
- **Environments** (`box/env.ts`). Every program starts from the box's
  environment, its services' and its creator's, as the helper is given it,
  the container's with what the image's entrypoint adds,
  less the helper's own, `$FLEET_GATEWAY`, `$FLEET_BOX_TOKEN` and
  `$FLEET_BOX_ROOT`; with `/fleet/bin` first on its PATH, once, whatever a
  call gives, and `$FLEET_ADDRESS`, the box's own socket, its programs'
  address of the gateway; then what the call adds.
- **Process groups.** A spawned program and what it starts share a process
  group, but what starts a session of its own; the call's end and the
  helper's end end it.
- **Back pressure.** A program's output is read only as fast as the call
  takes it: once enough waits, its streams pause until the caller catches
  up, as HTTP/2's flow control paces the call.
- **A helper is what it is given**: its processes (`box/processes.ts`), its
  files (`box/files.ts`) and its tree
  (`provision.ts`), so a test serves
  one in its own process, its layout under a folder of its own.

## Built on

- `@sleepymug/fleet-protocol`, for the API and the layout, its `net`, for
  the tunnel, and its `pack`, for trees.
- `@connectrpc/connect-node`, which serves the API.

The gateway copies these into a box as installed on the host; none of them
is native, so any Node 22.18 or later runs them, which the packages that
run in a box, fleet-box, fleet-protocol and fleet-service-client, are built against, with Node 22.18's types, so that
they use nothing a later Node has alone. `pnpm test:node-floor` runs their tests
on that Node, in Docker's `node:22.18.0-slim`
(scripts/test-node-floor.mjs).

## How it runs

The gateway's Docker driver makes each box's container run
`/usr/local/bin/node /opt/fleet/lib/helper/main.js`, an init first, which
passes on the SIGTERM of `docker stop`, and the helper runs until the box
stops.
