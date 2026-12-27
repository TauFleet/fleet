# fleet-gateway

fleet's gateway, `@sleepymug/fleet-gateway`: the hub everything dials. It keeps
boxes, each a container with fleet's helper in it while it runs
(docs/fleet-box/helper/index.md), for as long as their creators want them;
it admits the images boxes run, each one the box backend has that passes
its compatibility check; it takes in services,
each served by its fleet server over a tunnel the server opens to it
(docs/fleet-gateway/services/index.md); and it carries each call to where it goes:
a box's to its helper, a service's to its server. It serves two services
itself: `tau`, which calls the agents of the services that serve tau's API
(docs/fleet-gateway/tau.md), and `fleet`, its own API, for the programs of
a box holding its `call` (docs/fleet-gateway/fleet.md), each bringing its
package, the client one uses outside a box, into the box; and it calls models for its users, with
pi-ai, which it runs, and the credentials it keeps, each user's own and
the public ones (docs/fleet-gateway/models.md). What each call may do is
what its principal holds, its caps, each a service's, its own among them
(docs/fleet-gateway/caps.md). It dials
nothing itself but the models' providers, so a box, the gateway and a
service's server may each be on a machine of its own. It knows nothing of
dsh; of agents, tau's API alone; and of models, pi-ai's API and wire: a box
is its id, its labels, its lineage, its caps and its services' clients; a
service is its name, its schema, its classes of caps and its server. The names fleet
gives things are docs/VOCAB.md's.

## Provides

- `fleet-gateway`, the command that runs the gateway
  ([The command](#the-command)); its clients' command, `fleet`, is the
  fleet SDK's (docs/fleet/cli/index.md).
- `@sleepymug/fleet-gateway/gateway`: `FleetGateway.open({ paths, driver, platform,
  image })`, the gateway in its home, until its `close()`, and `serve(gateway,
  { clients, boxes }, { authenticator, tcp?, log? })`,
  which serves it on its sockets, its clients', its boxes' helpers', and
  each box's own, and on a TCP port, `tcp`'s `address`, with its `tls`, if
  given, until it is closed, which comes before the gateway's; `fleetPaths`,
  `fleetHome()`, the gateway's home; `systemPlatform`; its drivers,
  `DockerDriver` and `LocalDriver`; and `Authenticator`, which finds the
  user a token is of, `authenticate(token)`, and the admin, `admin()`,
  `FileUsers`, the users of a file and their tokens, and `MemoryUsers`,
  those in memory, for a test or a gateway embedded in a program, whose
  `add(id, admin?)` adds a user, the admin if asked, and gives a new token
  of its ([Users](#users)).
- `@sleepymug/fleet-gateway/testing` (`testing.ts`), a gateway for a test, as a
  service's server is tested with: `TestGateway.open({ log?, users?,
  tcp?, models? })`, served on a loopback TCP port too, `tcp`, if asked, in a folder
  of its own, on its own sockets, its boxes local ones, its users a
  `MemoryUsers` with its admin, `admin` (`ADMIN`), unless `users` gives its
  own, `{ authenticator, token }`, the token the admin's; its models with
  `models`' custom providers, lanes, `retry` and `stallMs`, as the config
  file says them, `models.heartbeatMs`, how often a call's stream says it
  is alive, which a test shortens, and `models.env` its own environment, whose credentials are public, none
  without it, no file of this machine's among them; with a client of
  it, `fleet`, on its socket, saying the admin's token, `token`, whose
  `serve` serves the service under test; `client(id, { admin?, address? })`,
  a client of another user's, added to its `MemoryUsers`, the admin in
  place of `admin` if asked, on its socket, or at `address`, as `tcp`, closed with
  the gateway; `box(spec)`, a box made, as `fleet.create` makes one, with its
  `grant` and `revoke`, and started, a `TestBox`, whose `run(source,
  args)` runs an ES module from its `/fleet/programs`, giving what it wrote
  to stdout, and `path(path)` says where a path of its layout is here;
  `restart()`, a gateway again in the same home; and `close()`, which
  removes it all, as `open` does when it fails. A local box's programs
  run on this machine, as the test's user; its layout alone is its own.

  ```ts
  const gateway = await TestGateway.open()
  t.after(() => gateway.close())
  await gateway.fleet.serve(notesService(notebooks))
  const box = await gateway.box()                         // holding notes:call, as every box does
  await box.run("import { notes } from '@fleet/notes'; console.log((await notes.add({ text: 'hi' })).id)")
  ```

The gateway's **home** is `$FLEET_HOME`, or `~/.fleet`:

| Place | What it holds |
|---|---|
| `fleet.sock` | Its clients' socket, its address for them (docs/fleet/index.md): its owner's alone, mode 0600. |
| `users.json` | The file authenticator's users and the hashes of their tokens ([Users](#users)), unless `--auth` names another file; mode 0600. |
| `gateway/gateway.sock` | Its boxes' socket, which their helpers dial, in a folder every box mounts at `/run/fleet/gateway`. |
| `box-sockets/<id>/fleet.sock` | Each box's own socket, its programs' address of the gateway, on which they call its services, and, for a box holding `fleet:call`, the gateway's API, in a folder that box alone mounts at `/run/fleet/box`, made with the box, served from then on, and removed with it. |
| `fleet.db` | Its database, SQLite's, mode 0600: the images admitted, the services' specs, which trees the store has, and the installation's id ([The database](#the-database)); `fleet.db-wal` beside it while a gateway runs, and `fleet.db.v<n>`, a copy from before it was migrated. |
| `boxes/<id>.json` | Each box it made, as it made it: its id, its image's name, the image's id, reference, description and Node, with its version, as admitted then, the digest of the helper copied into it, its labels, environment, its token's SHA-256 hash, when, who made it, a user, its lineage, the box it was made for, its maker, if any, and that box's lineage; and the digest of the tree its helper last installed whole (`boxes/registry.ts`). |
| `caps.json` | What each holder holds, each instance, each service declared with its classes, the users known and the admin as last known, mode 0600 (docs/fleet-gateway/caps.md). |
| `store/<digest>/` | Trees by their digest: the helper, services' packages, their clients, and what the clients import (`store.ts`). |
| `models/credentials/public.json`, `models/credentials/users/<user>.json` | The models' credentials, the public ones and each user's own, by provider, as pi's `auth.json` has them, mode 0600 (docs/fleet-gateway/models.md). |
| `models/usage.jsonl` | Each call of a model's usage, a JSON line a call, mode 0600. |

## The command

```
fleet-gateway [--image <image>] [--driver docker|local]
              [--listen <url> [--tls-cert <file> --tls-key <file>]]
              [--auth file[:<path>]] [--config <file>]
fleet-gateway init [<user>]
fleet-gateway user add <user> [--admin]
fleet-gateway user rm <user>
fleet-gateway user list
fleet-gateway token create <user> <name>
fleet-gateway token rm <user> <name>
```

- It runs the gateway, until SIGINT or SIGTERM, its home in `$FLEET_HOME`,
  or `~/.fleet`, serving its clients on `fleet.sock` there; its boxes run
  on, and their helpers dial the next gateway, but local ones, which it
  stops, and it closes the connections pi-ai keeps to providers for their
  next call, so that it exits at once. Every call says a user's token ([Users](#users)); one that starts
  with no user that has a token says in its log that nobody can call yet,
  and how to make one.
- `--listen` serves its clients on a TCP port too: `http://host:port`, or
  `https://host:port` with `--tls-cert` and `--tls-key`, a certificate and
  its key, PEM; plain TCP off the loopback is said in its log, its calls'
  tokens crossing the network in the clear. It needs a driver that isolates its boxes
  (`BoxDriver.isolates`), Docker's, and fails to start with the local one:
  a local box runs as this machine's user that runs the gateway, so a user
  over the port could, from a box of its own, read the gateway's home, or
  its user's client config and the admin's token in it, and do
  everything.
- `--auth` names the authenticator, which finds the user a token is of:
  `file`, `users.json` in the home, or `file:<path>`, the file it names.
  `init` is run once, on the gateway's machine, as its user: it makes
  `<user>`, by default this machine's user's name, the admin, unless
  another is, which it refuses, makes a token of its,
  `init`, or `init-2` and on for the next free name, and writes the client
  config (docs/fleet/index.md#design), `$FLEET_CONFIG` or
  `fleet/config.yaml` in `$XDG_CONFIG_HOME`, or `~/.config`, saying the
  home's `fleet.sock` and that token, the file mode 0600 and its folders
  0700, so that `fleet` and the fleet SDK on this machine reach the gateway
  as the admin; a config that holds a token already it leaves as it is,
  and does nothing. `user` and `token` manage that file's users and their tokens, the
  gateway running or not: `user add` adds a user, or, `--admin`, makes one
  the admin, in place of any other; `token create` prints a token, this once,
  which the file keeps the hash of; `token rm` and `user rm` take effect
  from the next call on. `user rm` removes a user's tokens and keeps its
  id, removed, which `user add` refuses, so that no user added later takes
  the boxes and private services stamped with it; its boxes stay, no
  other user's to reach. `user list` shows each user, whether it is the
  admin, and its tokens' names, a user removed as `removed`.
- It admits `--image`, an image Docker has, by default
  `node:26.9.0-trixie`, as `default`, which each box made without an image
  of its own runs; one that is not compatible is said in its log, and each
  box that needs it is refused until Docker has one that is.
- `--driver local` makes each box a folder in the home, and every image
  this machine itself, and its helper a process here, which nothing
  isolates, so it serves no TCP port.
- Each option may be said in its **config file** instead (`config.ts`),
  YAML, the gateway's alone, apart from its home, which keeps its state,
  and from a client's config: `$FLEET_GATEWAY_CONFIG`, or
  `fleet-gateway/config.yaml` in `$XDG_CONFIG_HOME`, or `~/.config`, unless
  `--config` names another. The command line comes first, then
  `$FLEET_HOME`, then the file, then the defaults, each thing as the first
  that says it says it; `listen` and its `tls` are one thing, taken
  together from where `listen` is said, so `--listen` alone is a port
  without the file's certificate, and a certificate said without a
  `listen` beside it fails. A path in it is relative
  to its folder, a leading `~` the user's home; none there says nothing,
  and a field it does not know fails the command, saying where and why.
  The `init`, `user` and `token` commands read it too, for the home and
  the authenticator. It alone says what of the models is not pi-ai's own:
  `lanes`, how many calls of them run at once; `retry`, how a call is
  tried again while none of its response has reached its caller, and
  `stallMs`, how long a response falls silent before it is given up; and
  `providers`, custom ones, and overrides of pi-ai's own models, as pi's
  `models.json` has them (docs/fleet-gateway/models.md):

  ```yaml
  home: ~/.fleet                      # where it keeps its state
  listen: https://0.0.0.0:7443        # a TCP port, plain http:// or https://
  tls:                                # an https:// port's certificate and key
    cert: /etc/fleet/cert.pem
    key: /etc/fleet/key.pem
  image: node:26.9.0-trixie           # its own image
  driver: docker                      # or local
  auth: file                          # or file:<path>
  lanes: 4                            # calls of models at once, at most
  retry: {retries: 5, delayMs: 500, maxDelayMs: 60000}  # a call tried again
  stallMs: 300000                     # a response silent this long is given up
  providers:                          # custom providers of models
    local:
      api: openai-completions
      baseUrl: http://localhost:11434/v1
      models: [{id: llama3.1:8b}]
    openai-codex:                     # overrides of pi-ai's own models
      modelOverrides:
        gpt-6.2-astra: {contextWindow: 1000000}
  ```
- Exit codes: `0` once interrupted, or an `init`, `user` or `token`
  command done;
  `1` when the gateway fails to start, or such a command fails; `2` on a
  mistaken command line, with a pointer to `--help`; `141` when the reader of
  its output is gone, as `fleet-gateway … | head` leaves it once it read its
  lines, as a program that SIGPIPE ends, which Node ignores: a command ends at
  once, saying nothing; the gateway stops as an interrupt stops it first.

## Users

Every call of a client's, on its clients' socket or over TCP alike, is a
user's: its **principal**, found before the call goes anywhere
(`auth/principal.ts`, `http/callers.ts`), and handed to what serves it in
its context, is the user of the token it says, `authorization: Bearer
<token>`, the scheme in any case, as the authenticator finds it, by its
id. The gateway's **admin** is the one user `fleet-gateway init` makes, or
`user add --admin` names, granted the admin's caps as the gateway first
knows it as the admin, another user a user's (docs/fleet-gateway/caps.md).
A call that says no token, a token no
user has, or an authorization that says no bearer token, is refused,
`unauthenticated`, told to say a token made with `fleet-gateway token
create`, or `fleet-gateway init`; an authenticator that fails is said in
the gateway's log, and the call refused, `internal`, its failure told no
caller. The socket, its owner's alone, keeps everyone else from the
gateway; the token says which user calls.

Users are kept apart first, and within a user a call does what its
principal holds (docs/fleet-gateway/caps.md). Each user makes boxes, each
**owned** by it, its id stamped on the box as made (`Box.owner`), and
manages those it made, and those made for its boxes: `Boxes.List` gives a
caller the boxes it manages, and every other call of a box, of the
gateway's API or the box's own, takes one it does not for one not known,
`NO_BOX`. What every user shares is changed only by a holder of the cap
for it (docs/fleet-gateway/caps.md), refused to another,
`permission_denied`: checking, admitting and forgetting images, serving a
public service, and setting and dropping a public credential.

A box's program calls as the **box**, on the box's own socket, which says
it: the box is its owner's, and does what it holds, of its owner's: the
gateway's API and the models holding `fleet:call`, the boxes it manages,
and each service whose `call` it holds (docs/fleet-gateway/fleet.md).

Each user serves services as its own (docs/fleet-gateway/services/index.md):
a **private** one, by default, its name its own, reached from its boxes
and by it as a client; or, holding `fleet:services.public`, a **public**
one, its name the gateway's, reached from every box and by every client,
its tunnel refused to another, `permission_denied`. No one, the admin
neither, reaches another's private service. Either is told who each call
is from, the box, its owner and its lineage, or the client's user, and the
caps it holds of the service (`Caller`).

The **authenticator** is given to the surface, never loaded: its methods,
`authenticate(token)`, the user a token is of, or none, and `admin()`, the
admin's id, or none. `FileUsers` (`auth/file.ts`) keeps its users in a
JSON file, the admin's id, `admin`, and, of each user, by each token's
name, the token's SHA-256 and when it was made, never the
token itself, which `createToken` gives once; and the id of each user
removed, `{ "removed": <when> }`, kept so that `setUser` takes it no more.
The file, its owner's alone, is checked as it is read, its errors naming
it; each change is made under its lock, `users.json.lock`, made only if
none is there, so that changes made side by side are all kept, a lock
still there after two seconds failing the change, saying it, since one a
command that died left is for its user to remove; and written whole to a
file of its own and renamed into place. It is read again once it
changes, so a token removed is known no more from the next call on. It is
this authenticator's alone: another, as one on a database, keeps its users
where it will, and the gateway asks it the same.

## Its HTTP/2 surface

Every socket, and the TCP port, takes HTTP/2 and HTTP/1.1 alike
(docs/fleet-protocol/net.md), so a Connect, gRPC or gRPC-Web client calls the
gateway, and so does curl for a call that answers once. The TCP port, if
`--listen` asks for one, takes what the clients' socket does, each call a
user's ([Users](#users)). What is where is fleet-protocol's wire
(docs/fleet-protocol/index.md):

| On | Path | What it is |
|---|---|---|
| clients' | `/fleet.gateway.v1.Boxes/*`, `Images/*`, `Services/*`, `Models/*`, `Caps/*` | The gateway's own API (below), for a caller holding `fleet:call`. |
| clients' | `/models/messages` | A call of a model, in pi-ai's own wire, pi-messages, which the gateway serves itself, refusing a call as that wire has it (docs/fleet-gateway/models.md). |
| clients' | `/boxes/<id>/fleet.box.v1.Box/*` | A box's API, carried to the helper of the box, started; a box that is not fails, `NOT_STARTED`, and the call starts none. `Box.Terminal` the gateway serves itself, through the box's driver (`api/terminal.ts`). |
| clients' | `/services/<name>/<package>.<Service>/*` | A service, the caller's own by the name, else the public one, for a caller holding its `call`, carried to its server, told the call is a client's, and whose, and the caps it holds of it; but `tau`, the gateway's own, which it serves (docs/fleet-gateway/tau.md). |
| clients' | `/fleet/tunnel`, a WebSocket | A service's server's tunnel, naming the service and its spec, served as its principal's; a public service's, a holder's of `fleet:services.public`. |
| boxes' | `/fleet/tunnel`, a WebSocket | A box's helper's tunnel, saying its box's token. |
| a box's own | `/services/<name>/<package>.<Service>/*` | A service, called by a box's program, the box the one whose socket the call came on: the one the name resolves to for its owner, its own, else the public one, `NO_SERVICE` while none is served, for a box holding its `call`; carried to the service's server, told the box, its labels, its owner and its lineage, and the caps it holds of it; or `tau`, the gateway's own. |
| a box's own | what the clients' socket takes, but tunnels | The gateway's API, a call of a model and a box's API, as the box's, for a box holding `fleet:call` (docs/fleet-gateway/fleet.md). |

A call is carried as it came, its headers, body and trailers, both ways as
they come, never decoded, but those the gateway serves itself, of its own
`tau` and of its models; a caller's `fleet-` headers are dropped, so what
fleet's headers say, the gateway alone says; a token, a box's or a user's,
its `authorization`, goes no further than the gateway. A call refused is refused as
its protocol has it, with a `fleet.gateway.v1.Failure` detail giving the reason:
`NO_BOX`, `BOX_GONE`, `NOT_STARTED`, `NO_SERVICE`, `UNKNOWN_SPEC`,
`NO_PACKAGE`, `NAME_TAKEN`, `NO_IMAGE` or `NOT_COMPATIBLE`, the last with
the compatibility check's report, a `CheckImageResponse`, a detail too.

The gateway's API, `fleet.gateway.v1` (packages/fleet-protocol/proto/fleet/gateway/v1):

| Method | What it does |
|---|---|
| `Boxes.Create { image, labels, env, maker, grant, revoke }` | Make a box, stopped, from the image admitted by the name `image`, `default` without it, owned by its caller, a box's owner for a box, for its maker, `maker`, a box its caller manages, else the calling box, else its user, its `parent` the maker; granted its default caps of what its maker holds, those `grant` names, less those `revoke` does, its environment that of each service whose `call` it holds now, and its own; and give it back. As it starts, it is given the client of each service whose `call` it holds then (docs/fleet-gateway/caps.md). |
| `Boxes.List { labels }`, `Boxes.Get { box }` | Every box its caller manages, oldest first, or those whose labels hold each of `labels`; one box. |
| `Boxes.Start`, `Stop`, `Remove { box }` | A box's life: started, it runs until it is stopped; removed, the boxes made for it, and theirs, are removed first. |
| `Boxes.Watch { box }` | The box's state, now and at each change, until it is removed or the call is cancelled. |
| `Images.Check { image }` | The compatibility check of an image Docker has, as it names it: each requirement, met or not, with what it needs and what the image has. |
| `Images.Admit { name, image, description }` | Check an image Docker has, and admit it by `name`, in place of what had it; refused, `NOT_COMPATIBLE`, unless it meets every requirement. |
| `Images.List {}`, `Images.Remove { name }` | The images admitted, `default` first; a name forgotten, the boxes made from it running on. `default` stays. |
| `Services.Stage { name, description, schema, services, package, env, public, caps }` | Stage a service's spec, private or public, a tau backend if it serves tau's API (docs/fleet-gateway/tau.md), with its classes of caps: check it, make its client, keep both; answer its digest, and whether the package is to be uploaded. `tau` and `fleet` are the gateway's own, which none stages. |
| `Services.Upload`, a stream | Take in a package: its digest, then its tar archive. |
| `Services.List {}` | The services registered now, the gateway's own `tau` and `fleet` among them. |
| `Services.Forget { name }` | Forget a service not registered now, a client's own, else the public one, with every cap of it held (docs/fleet-gateway/caps.md). |
| `Models.List {}`, `Models.Providers {}` | The models the caller can use now; every provider, and whose credential the caller's calls of it use (docs/fleet-gateway/models.md). |
| `Models.Login`, a stream each way, `Models.Logout { provider, public }` | pi-ai's login of a provider, relayed, keeping the caller's own credential, or the public one, a holder's of `fleet:credentials.public`; a credential dropped. |
| `Caps.List`, `Grant`, `Revoke`, `Create`, `Destroy` | The caps a holder holds, granted and revoked, and a service's instances created and destroyed (docs/fleet-gateway/caps.md). |

## Design

- **Two layers.** The domain, `gateway.ts` with `boxes/`, `images/` and
  `services/`, keeps the boxes, the images and the services and never sees
  HTTP; the surface,
  `http/` with `api/`, holds nothing, and asks the domain where
  each call goes. Each part is given what it uses: `FleetGateway` its home's
  paths, its `BoxDriver`, and its `Platform` (`platform.ts`: `log`, `now`,
  `newId`, `newToken` and `after`, a timer that keeps nothing alive).
- **A driver keeps the containers** (`boxes/driver.ts`): it makes, starts,
  stops and removes a box's container, says whether it runs, and runs a
  terminal in it; and it says where boxes run, which images its backend
  has, and runs a script, and the helper's check, in one, for the
  compatibility check; nothing else. `DockerDriver` runs Docker's CLI: each
  container named by its box's id, labelled `fleet.box` and
  `fleet.label.<key>`, from the image's id, as root, with an init first,
  the image's Node and the helper as the arguments of the image's
  entrypoint, which runs the helper as it runs what it is given, its setup
  done, or as the container's command for an image without one, the
  image's own command never run; the helper told the gateway's socket and
  its box's token, given through Docker's own environment so that it is on
  no command line, the folder of the boxes' socket mounted, and the box's
  own socket's folder; the helper
  is copied in as it is made, a tar archive at the container's root,
  `docker cp -`, so that an image without `/opt` gets one. A script runs in
  an image as `docker run --rm --user 0 --entrypoint /bin/sh`, and the
  helper's check in a container made as a box's is, on Docker's default
  network as a box is, without the boxes' socket, removed after: the check
  is of compatibility, not of what a script reaches; Docker pulls none.
  `LocalDriver` makes a box a folder here, its layout rooted there, and the
  helper as built a process here, for tests and for trying fleet out; every
  image is this machine; nothing isolates such a box, which its driver
  says, `isolates` false, Docker's true.
- **A box's programs reach the gateway on the box's own socket**
  (`http/server.ts`), their address of it, `$FLEET_ADDRESS`, which the
  gateway serves, in a folder of the box's under its home,
  `box-sockets/<id>/`, which the box alone mounts, at `/run/fleet/box`:
  which socket a call came on says which box it is from, so it says no
  token, and every program in the box may call as the box, the box being
  its own. One routing serves a client's call and a box's alike, each as
  its principal's (`auth/principal.ts`): a box's services, and, for a box
  holding `fleet:call`, what a client reaches, as the box; the socket takes no
  tunnel, so no box serves a service. The domain makes the folder as the box is made,
  before its container, which mounts it, and removes it with the box; the
  surface serves the socket in it through `BoxSockets`, which the domain
  asks to open each box's as the surface starts and as a box is made, and
  to close it as the box is removed. A folder is mounted, not the socket,
  so a gateway that restarts serves the box again on a socket made anew.
  The boxes' socket, mounted in every box, takes the helpers' tunnels
  alone.
- **An image is admitted once it is compatible** (`images/`). The
  compatibility check (`images/compat.ts`) is requirements, each met or
  not by what is found of the image, so that one more is one more of
  them: the platform the boxes run on, `/bin/sh`, `kill` in it or on its
  PATH, which the driver's terminals need, `bash` on its PATH, for the
  programs agents run, Node, on its PATH, as new as fleet-box's
  `engines` asks, 22.18, which runs the helper, and the helper
  itself, run on that Node as a box runs it, through the image's
  entrypoint if it has one, found to run as the user the container starts
  it as, root, given `$FLEET_GATEWAY` and `$FLEET_BOX_TOKEN`: an entrypoint
  that runs something else, drops root, or clears the environment, is
  not compatible. What is found is the driver's: the image's platform and
  entrypoint, what a script prints, run by the image's `/bin/sh`, and what
  the helper says of itself, given `$FLEET_HELPER_CHECK`, the entrypoint's
  output around it. An image admitted is kept as Docker knew it then,
  by its id, which the boxes made from it run, whatever its name names
  later; one admitted against other requirements than the check's now is
  checked again as a box is made from it. `default` is the image `fleet
  serve --image` names, `node:26.9.0-trixie` without it, which the gateway
  admits as it opens, saying in its log why if it cannot, and again as a
  box needs it, once Docker's image by that name, or what the check asks,
  is not what it was admitted as.
- **The helper is the gateway's** (`gateway.ts`): fleet-box as installed
  beside it, staged in the store for the boxes' platform with what it
  depends on, none of it native, as the first box is made, and copied
  into each box at `/opt/fleet`; the box's record keeps its digest, so a
  box keeps the helper it was made with, as it keeps its image. No image
  holds fleet's own.
- **A terminal is the driver's** (`api/terminal.ts`), so no image needs
  anything native for one: `Box.Terminal` is one call for as long as the
  terminal runs, and ending the call hangs it up, SIGHUP for its program,
  which a shell passes on to its jobs, then SIGKILL after its grace period.
  `DockerDriver`'s is an exec of Docker's on a pseudo-terminal Docker makes,
  through its Engine API on the daemon's Unix socket
  (`boxes/docker-engine.ts`), the Docker CLI's `docker exec -t` taking a
  terminal of its own: the program, as root, given its environment, its
  working folder and its size, is run by the box's `sh`, in the
  container's environment the exec has, the helper's variables among it,
  `$FLEET_GATEWAY` and `$FLEET_BOX_TOKEN`, since whoever has a terminal
  owns the box, unlike a program the helper runs; it puts the services'
  commands first on its PATH and the box's own socket in
  `$FLEET_ADDRESS`, and keeps its process id in
  `/run/fleet/terminals/`; a hang-up is `kill` of that id, in an exec of
  its own, Docker signalling no exec's process. `LocalDriver`'s is
  node-pty's, here, in the box's environment as its helper gives it, and
  the helper's variables. A
  terminal outlives a gateway that stops, its call gone, until its box
  stops.
- **A box's helper dials in** (`boxes/managed.ts`). A start starts the
  container, waits for the helper's tunnel, a container that stops first
  failing the start, gives the box its services' tree unless its record
  names that tree's digest, and only then is the box `started`: `STOPPED`, `STARTING`, `STARTED`,
  `STOPPING`, or `GONE`, its container removed by other means. A helper that
  dials in for a box the gateway did not start, as one a gateway before this
  one left running, has its box taken as started.
- **A box's services are those whose `call` it holds**: each name, as
  registered as the box was made, or granted the `call`, with its spec. Its
  tree (`boxes/contents.ts`) is made from them, and named by the digest of
  what it is made from, its image's facts with its services, so one whose
  services change is given its tree again as it next starts: each
  client in `node_modules/@fleet/<name>`, or the package that is a service's
  client linked by its name, with what the made clients import,
  fleet-service-client, staged from the gateway's own install, so
  the clients and what they import never drift apart and no image holds
  them; each service's own package in `services/<name>`, its commands linked
  in `bin`, made executable; and the box's README, `README.md`: fleet's
  part, what the box runs, its image as its record has it, its name,
  reference and description, and what every box has, as the compatibility
  check holds an image to, root, Node, with its version and path,
  `/bin/sh`, `kill`, `bash` and `tar`, then what the box's `/fleet` holds and how
  a program reaches a service,
  then each service's part, as its spec, its schema's comments and its
  commands say it, shown as it is, no client's words beside them. The helper
  installs it at `/fleet` as the box first starts. The gateway keeps its
  digest in the box's record, removed before an install and written after
  it, so a tree cut short is installed again, as is one a later gateway
  makes otherwise. Its environment is its
  services' as it is made, then its creator's, given the container as it
  is made.
- **The gateway's own services, `tau` and `fleet`** (`own/`,
  `api/tau.ts`), are served in its process: `tau`, tau's router in front
  of the caller's tau backends, which it calls over each backend's
  tunnel, as from the call's caller (docs/fleet-gateway/tau.md); `fleet`,
  its own API, to a box's programs, as the box
  (docs/fleet-gateway/fleet.md). Each spec is staged as any service's, as
  it is first needed, its package tau's, or the fleet SDK's, as installed
  beside the gateway, staged for the boxes' platform, its client, so that a
  box holding either's `call` as it starts gets the package and its
  commands, at the gateway's versions; their classes of caps are the gateway's own,
  declared as long as it runs (docs/fleet-gateway/caps.md).
- **A box's boxes are its lineage.** A box made for a box, by the box's
  program or as a client names it its maker, keeps that box and its lineage
  (`BoxRecord.parents`), which a service is told; removing a box removes the
  boxes made for it, and theirs, the last made first, then the box. Which
  boxes a box manages is its caps': those made for it, and theirs, on down,
  whatever was removed between (docs/fleet-gateway/caps.md).
- **The models are pi-ai's** (`models/`, `api/models.ts`,
  `http/messages.ts`), run in the gateway's process: a pi-ai collection for
  the public scope and one for each user's, each on its own credentials, a
  call going to the one whose credential it uses; the gateway tries a
  call's provider again while none of its response has reached its caller,
  and tells the caller why one failed and whether it may try again; each
  attempt holds a lane, and its usage is logged
  (docs/fleet-gateway/models.md).
- **When a box runs is its creator's to say.** A box runs from its start
  until it is stopped, or removed; the gateway starts and stops none of its
  own accord, and a call of a box's API needs the box started, which the
  call does not do. Whatever its creator knows of what uses the box, such as
  dsh-tau's idle stop (https://github.com/TauFleet/dsh-tau/blob/dev/docs/dsh-tau/runs.md), is its creator's.
- **One operation at a time.** A box's operations, a start, a stop, a
  removal, run one after another; calls of its API run as they come.
- **A box's record comes first.** The gateway writes a box's record before
  it makes its container, and removes the container before the record, so
  a gateway that dies on the way leaves a record without a container, a
  box gone, never a container no record knows; a container that cannot be
  made has its record deleted.
- **A box gone.** A box whose container is not there when it is asked to
  start fails with `BOX_GONE`, and is `GONE`: the gateway does not make it
  again, since only its maker knows what was in it.
- **A gateway started later** knows the boxes its registry has, and the
  specs its database keeps; a running box's helper and a service's server dial
  it again on their own, the server staging its spec again if the gateway
  lost it.
- **When the gateway stops**, its boxes run on, their helpers dialing the
  next gateway, but a driver's whose boxes cannot outlive it, as
  `LocalDriver`'s, which it ends as it closes (`BoxDriver.close`). Its
  surface is closed first, then the gateway, `FleetGateway.close`, which
  waits for what it does unasked, admitting its own image and taking boxes
  as started, and closes its database last.

## The database

The gateway keeps its records in one SQLite database, `fleet.db` in its home,
through node:sqlite, its queries Kysely's:

| Table | What it holds |
|---|---|
| `images` | Each image admitted, by name: the image as Docker names it and its id then, its Node's path and version, what it is for, when, and what the check asked (`images/records.ts`). |
| `specs` | Each service's spec as staged, by its digest, and the tree of the client made from its schema (`services/records.ts`). |
| `trees` | Each tree in the store, by its digest, and when it came in (`trees.ts`): its folder is moved in first, then its row written, so a tree with a row is there, whole. |
| `installation` | One row: the installation's id, which some of pi-ai's logins say, made as a gateway first opens in the home (`installation.ts`). |

- **One process has it open**, on one connection, from before the gateway
  reads anything else of its home until it is closed: a second gateway on
  the home fails to start, saying that one runs, and so does any other
  program that opens the file meanwhile. What a write said it kept is kept
  through a loss of power.
- **SQL is in the record stores alone**, each beside what it is of, taking
  and giving records and deciding nothing; what follows from them is the
  classes' that use them. A column is a plain value of a record's; what a
  record nests is JSON. The schema says what must hold: a spec's client
  refers to its tree; its package does not, since it is uploaded after its
  spec is staged.
- **One statement, or a transaction** (`db/database.ts`).
  `db.records.images.get(name)` runs a statement of its own;
  `db.transaction(async records => { … })` runs several as one, on the
  stores it gives, `records.images` and the others, keeping all they wrote
  if it succeeds and nothing if it fails. A transaction has the one
  connection until it ends, so every other use of the database waits for
  it: in one, only its records are awaited, never a file, a container or the
  network, which are gathered before it, or acted on after. `db.records`
  inside one would wait for itself, and fails at once instead.
- **Migrations** (`db/migrations.ts`) are the ordered steps that make the
  schema, SQL each; the database keeps how many it had, its version. As it
  opens, those it lacks run, each in a transaction with its version, so one
  that fails leaves the database as the step before it did, and the gateway
  does not start. A database that had some already is first copied beside
  itself, `fleet.db.v<its version>`. There is no way back but that copy: a
  database newer than the gateway is refused.
- **To add one**, append a step to `MIGRATIONS`, and say its tables in
  `db/schema.ts`; one that was released is never changed, while one no
  release has is edited in place. SQLite changes little of a table that is
  there: a step makes a new one, copies the rows, drops the old and renames
  the new. Foreign keys are off as steps run, so that the drop takes no
  rows that refer to it along, and are checked before the step is kept.

## Not yet

- The boxes' socket is reachable from every box, each box's helper known
  by its token alone, which gives it what its box holds; a
  token one box leaks lets another take its tunnel. Each box's helper is to
  dial a socket of its own, in the folder that box alone mounts, so that
  the socket says the box, as a box's own socket does for its programs,
  and boxes carry no token.
- A public name is taken by whichever holder of `fleet:services.public`
  serves it first, for as long as its tunnel lasts; none keeps it between.
- A box on another machine needs a driver there, a process of its own that
  dials the gateway and keeps the containers, behind the same `BoxDriver`.
- Nothing removes a box its creator forgets: `fleet box list` shows it, and
  `fleet box rm` removes it.

## Built on

- `@sleepymug/fleet-protocol` (docs/fleet-protocol/index.md), with its
  `net` (docs/fleet-protocol/net.md) and `pack`
  (docs/fleet-protocol/pack.md); its own codegen, for the services'
  clients (docs/fleet-gateway/codegen.md), with fleet-service-client, which the
  clients import.
- tau's `@sleepymug/tau/router` and `@sleepymug/tau/rpc`, for its
  service `tau` (docs/fleet-gateway/tau.md); tau's package and the fleet
  SDK's, `@sleepymug/fleet`, as installed beside it, the clients of its
  own services (docs/fleet-gateway/fleet.md).
- pi-ai, `@earendil-works/pi-ai`, for its models, their providers,
  credentials and logins, and their wire, pi-messages
  (docs/fleet-gateway/models.md).
- node:sqlite, for its database, and Kysely, for its queries.
- `@connectrpc/connect-node`, for the gateway's own API, as a peer, with
  `@connectrpc/connect` and `@bufbuild/protobuf` (docs/fleet/index.md).
- The Docker CLI, and Docker's Engine API for terminals, through
  `DockerDriver`; fleet-box, the helper, which the gateway copies into
  each box, and which the local driver runs as built; node-pty, for the
  local driver's terminals.

## How it runs

After `pnpm build`, with `node:26.9.0-trixie` pulled, `fleet-gateway init`,
once, makes this machine's user its admin, and `fleet-gateway` serves the
gateway in `~/.fleet`, and prints what it does on stderr:

```
$ fleet-gateway init
added the admin me, init, in /home/me/.fleet/users.json, and wrote /home/me/.config/fleet/config.yaml, which reaches /home/me/.fleet/fleet.sock as me
$ fleet-gateway
fleet: serving on /home/me/.fleet/fleet.sock, and to its boxes on /home/me/.fleet/gateway/gateway.sock
fleet: admitted node:26.9.0-trixie as the image default, Node v26.9.0 at /usr/local/bin/node
fleet: registered the private service notes of me, its spec df25104f81f2
fleet: created box-2ba2a3b021b9ddef for me who=me
fleet: removed box-2ba2a3b021b9ddef
```
