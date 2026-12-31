# fleet-gateway

fleet's gateway, `@sleepymug/fleet-gateway`: the hub everything dials. It keeps
boxes, each a container with fleet's helper in it while it runs
(docs/fleet-box/helper/index.md), for as long as their creators want them,
and the volumes they mount (docs/fleet-gateway/volumes.md);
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
  { clients, boxes }, { tcp?, log? })`,
  which serves it on its sockets, its clients', its boxes' helpers', and
  each box's own, and on a TCP port, `tcp`'s `address`, with its `tls`, if
  given, until it is closed, which comes before the gateway's; `makeAdmin(paths,
  user)`, which makes the first admin of the gateway of a home, unless `user`
  is its admin already, and gives a new token of its, while no gateway runs
  there ([Users](#users)); `fleetPaths`, `fleetHome()`, the gateway's home;
  `systemPlatform`; and its drivers, `DockerDriver` and `LocalDriver`.
- `@sleepymug/fleet-gateway/testing` (`testing.ts`), a gateway for a test, as a
  service's server is tested with: `TestGateway.open({ log?,
  tcp?, models? })`, served on a loopback TCP port too, `tcp`, if asked, in a folder
  of its own, on its own sockets, its boxes local ones, its admin `admin`
  (`ADMIN`); its models with
  `models`' custom providers, lanes, `retry` and `stallMs`, as the config
  file says them, `models.heartbeatMs`, how often a call's stream says it
  is alive, which a test shortens, and `models.env` its own environment, whose credentials are public, none
  without it, no file of this machine's among them; with a client of
  it, `fleet`, on its socket, saying the admin's token, `token`, whose
  `serve` serves the service under test; `client(id, { admin?, address? })`,
  a client of a user's, added if it is not there, and made the admin in
  place of `admin` if asked, saying a new token of its, on its socket, or at
  `address`, as `tcp`, closed with the gateway; `box(spec)`, a box made, as `fleet.create` makes one, with its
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
| `gateway/gateway.sock` | Its boxes' socket, which their helpers dial, in a folder every box mounts at `/run/fleet/gateway`. |
| `box-sockets/<id>/fleet.sock` | Each box's own socket, its programs' address of the gateway, on which they call its services, and, for a box holding `fleet:call`, the gateway's API, in a folder that box alone mounts at `/run/fleet/box`, made with the box, served from then on, and removed with it. |
| `fleet.db` | Its database, SQLite's, mode 0600: its users, their passwords' and tokens' hashes and their sessions, what models were used for, its boxes, what each holder holds, the images admitted, the services' specs, which trees the store has, and the installation's id ([The database](#the-database)); `fleet.db-wal` beside it while a gateway runs, and `fleet.db.v<n>`, a copy from before it was migrated. |
| `store/<digest>/` | Trees by their digest: the helper, services' packages, their clients, and what the clients import ([The store](#the-store)). |
| `models/credentials/public.json`, `models/credentials/users/<user>.json` | The models' credentials, the public ones and each user's own, by provider, as pi's `auth.json` has them, mode 0600 (docs/fleet-gateway/models.md). |

## The command

```
fleet-gateway [--image <image>] [--driver docker|local]
              [--listen <url> [--tls-cert <file> --tls-key <file>]]
              [--config <file>]
fleet-gateway init [<user>] [--config <file>]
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
  tokens and passwords crossing the network in the clear. It serves the web
  UI there too, which its log says the address of ([Sessions](#sessions)). It needs a driver that isolates its boxes
  (`BoxDriver.isolates`), Docker's, and fails to start with the local one:
  a local box runs as this machine's user that runs the gateway, so a user
  over the port could, from a box of its own, read the gateway's home, or
  its user's client config and the admin's token in it, and do
  everything.
- `init` makes the gateway's first admin, by default by this machine's
  user's name, or, for the admin there is, another token of its, and writes
  the client config (docs/fleet/index.md#design), `$FLEET_CONFIG` or
  `fleet/config.yaml` in `$XDG_CONFIG_HOME`, or `~/.config`, saying the
  home's `fleet.sock` and that token, the file mode 0600 and its folders
  0700, so that `fleet` and the fleet SDK on this machine reach the gateway
  as the admin. The token's name is `init`, or `init-2` and on, the next one
  free. It is run on the gateway's machine, as its user, while no gateway runs
  in the home: it opens the database itself, and is refused while a gateway
  has it. It is refused a user when the admin is another, saying who, and a
  config that holds a token already, which it leaves as it is, and does
  nothing.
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
  `init` reads it too, for the home. It alone says what of the models is not pi-ai's own:
  `lanes`, how many calls of them run at once; `retry`, how a call is
  tried again while none of its response has reached its caller, and
  `stallMs`, how long a response falls silent before it is given up; and
  `providers`, custom ones, and overrides of pi-ai's own models, as pi's
  `models.json` has them (docs/fleet-gateway/models.md):

  ```yaml
  home: ~/.fleet                      # where it keeps its state
  listen: https://0.0.0.0:10000        # a TCP port, plain http:// or https://
  tls:                                # an https:// port's certificate and key
    cert: /etc/fleet/cert.pem
    key: /etc/fleet/key.pem
  image: node:26.9.0-trixie           # its own image
  driver: docker                      # or local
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
- Exit codes: `0` once interrupted, or `init` done;
  `1` when the gateway fails to start, or `init` fails; `2` on a
  mistaken command line, with a pointer to `--help`; `141` when the reader of
  its output is gone, as `fleet-gateway … | head` leaves it once it read its
  lines, as a program that SIGPIPE ends, which Node ignores: a command ends at
  once, saying nothing; the gateway stops as an interrupt stops it first.

## Users

Every call of a client's, on its clients' socket or over TCP alike, is a
user's: its **principal**, found before the call goes anywhere
(`users/principal.ts`, `http/callers.ts`), and handed to what serves it in
its context, is the user of the token it says, `authorization: Bearer
<token>`, the scheme in any case. A call that says no token, a token no
user has, or an authorization that says no bearer token, is refused,
`unauthenticated`, told where a token comes from; a failure to look one up is
said in the gateway's log, and the call refused, `internal`, its failure told
no caller. The socket, its owner's alone, keeps everyone else from the
gateway; the token says which user calls.

The gateway keeps its users and their tokens in its database (`users/`). One
of them is its **admin**, granted the admin's caps
(docs/fleet-gateway/caps.md), `fleet:users.admin` among them, with which it
manages the others over the gateway's API, `fleet.gateway.v1.Users`, as with
`fleet user` and `fleet token` (docs/fleet/cli/index.md):

- **The first admin** is `fleet-gateway init`'s to make, before the gateway
  first runs, there being none to add it; and so is another token of the
  admin's, when it has lost its own.
- **A user is added** by an id, lowercase letters, digits, `.`, `_` and `-`,
  a letter or a digit first, with a user's caps and no token.
- **Another is made the admin** in place of the one there is, one at most, and
  the admin's caps move with it.
- **A token** is made by a name none of its user's others has, and said this
  once: the gateway keeps its SHA-256, when it was made, and whose call made
  it. A user's own clients list, make and remove its tokens, and a holder of
  `fleet:users.admin` any user's. A box is not its user here: a prompt may
  steer it, and a user's token is all its user may do, so its programs reach
  any user's tokens, its owner's too, only as the box holds
  `fleet:users.admin`.
- **A token removed** is refused from the next call on, and the tunnels
  opened with it are closed. A call under way goes on.
- **A user is removed** once it owns no box and no volume, refused before
  that, saying which it owns, and never while it is the admin; a holder of
  `fleet:boxes.admin` removes any user's boxes, and one of
  `fleet:volumes.admin` its volumes. Its sessions, its password, its tokens,
  what it holds, its instances and its private services, with their caps, go
  at once; then the tunnels it opened are closed, and its models' credentials
  deleted. Its id stays, removed, and is not taken again, so that whatever
  says the id still, as its usage does, says no one else.

Users are kept apart first, and within a user a call does what its
principal holds (docs/fleet-gateway/caps.md). Each user makes boxes, each
**owned** by it, its id stamped on the box as made (`Box.owner`), and
manages those it made, and those made for its boxes: `Boxes.List` gives a
caller the boxes it manages, and every other call of a box, of the
gateway's API or the box's own, takes one it does not for one not known,
`NO_BOX`. What every user shares is changed only by a holder of the cap
for it (docs/fleet-gateway/caps.md), refused to another,
`permission_denied`: checking, admitting and forgetting images, serving a
public service, setting and dropping a public credential, and managing the
users.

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

## Sessions

A person signs in to the **web UI** (docs/fleet-web/index.md), which the gateway
serves on its TCP port, at `/ui/`, and a browser, unlike a program, keeps no
token (`sessions/`, `api/sessions.ts`):

- **One signs in** with its user's password, or with a token of its user's
  (`Sessions.SignIn`, the one call made with neither). It gets a **session**,
  whose secret the browser keeps as a cookie, `HttpOnly`, and says on each call.
  The call's principal is then the session's user, as for a token of its. What
  is wrong of a user and a password is not said.
- **A password is its user's own to set**, with `fleet password` or in the UI,
  and no one else's to know. A user just added has none: it signs in with the
  first token it is given, and sets one. So does a user that forgot its own, with
  a new token from the admin. Setting it ends the user's other sessions, and
  leaves its tokens. A box sets none, as it reaches no token.
- **A session lasts** 30 days, or until it is signed out of. One signed in with a
  token goes when the token is removed.
- **What is kept** of a password is its scrypt hash, with its salt and the work
  it took; of a session, its secret's SHA-256. A hash takes a fifth of a second
  and 128 MB, and the gateway makes one at a time, so that is also how fast
  passwords are guessed.
- **A session is taken of a `POST` alone**, or a terminal's WebSocket, as every
  call of the UI's is one (`http/callers.ts`). A browser shows what it `GET`s as
  a page of the gateway's, which may do all its user may, and what answers at a
  box's path is what runs in the box, or at a service's its server.
- **A session is taken from the gateway's own pages alone**
  (`http/web-session.ts`). A browser sends a cookie to every port of a machine,
  and takes them all for one site, so `SameSite` does not keep another
  program's page on the same machine from calling with it. The gateway refuses a
  call with a session unless the browser says, in `sec-fetch-site` or `origin`,
  that a page of the gateway's makes it. A WebSocket comes with `origin` alone,
  which must be of the `Host` asked, so a proxy in front passes `Host` on.

## Its HTTP/2 surface

Every socket, and the TCP port, takes HTTP/2 and HTTP/1.1 alike
(docs/fleet-protocol/net.md), so a Connect, gRPC or gRPC-Web client calls the
gateway, and so does curl for a call that answers once. The TCP port, if
`--listen` asks for one, takes what the clients' socket does, each call a
user's ([Users](#users)). What is where is fleet-protocol's wire
(docs/fleet-protocol/index.md):

| On | Path | What it is |
|---|---|---|
| clients' | `/fleet.gateway.v1.Boxes/*`, `Volumes/*`, `Images/*`, `Services/*`, `Models/*`, `Caps/*`, `Users/*`, `Sessions/*` | The gateway's own API (below), for a caller holding `fleet:call`; `Sessions/SignIn` for anyone. |
| TCP port's | `/ui/*` | The web UI's files, for anyone: they hold nothing. `/` leads there. |
| clients' | `/models/messages` | A call of a model, in pi-ai's own wire, pi-messages, which the gateway serves itself, refusing a call as that wire has it (docs/fleet-gateway/models.md). |
| clients' | `/boxes/<id>/fleet.box.v1.Box/*` | A box's API, carried to the helper of the box, started; a box that is not fails, `NOT_STARTED`, and the call starts none. `Box.Terminal` the gateway serves itself, through the box's driver (`api/terminal.ts`). |
| clients' | `/boxes/<id>/terminal`, a WebSocket | A terminal in a box, for a browser, which cannot make a call that streams both ways: `Box.Terminal`'s messages, each behind its size, over the subprotocol `fleet-terminal` (`http/terminals.ts`). |
| clients' | `/services/<name>/<package>.<Service>/*` | A service, the caller's own by the name, else the public one, for a caller holding its `call`, carried to its server, told the call is a client's, and whose, and the caps it holds of it; but `tau`, the gateway's own, which it serves (docs/fleet-gateway/tau.md). |
| clients' | `/fleet/tunnel`, a WebSocket | A service's server's tunnel, naming the service and its spec, served as its principal's; a public service's, a holder's of `fleet:services.public`. |
| boxes' | `/fleet/tunnel`, a WebSocket | A box's helper's tunnel, saying its box's token. |
| a box's own | `/services/<name>/<package>.<Service>/*` | A service, called by a box's program, the box the one whose socket the call came on: the one the name resolves to for its owner, its own, else the public one, `NO_SERVICE` while none is served, for a box holding its `call`; carried to the service's server, told the box, its labels, its owner and its lineage, and the caps it holds of it; or `tau`, the gateway's own. |
| a box's own | what the clients' socket takes, but tunnels | The gateway's API, a call of a model and a box's API, as the box's, for a box holding `fleet:call` (docs/fleet-gateway/fleet.md). |

A call is carried as it came, its headers, body and trailers, both ways as
they come, never decoded, but those the gateway serves itself, of its own
`tau` and of its models; a caller's `fleet-` headers are dropped, so what
fleet's headers say, the gateway alone says; a token, a box's or a user's, its
`authorization`, and a session, its `cookie`, go no further than the gateway.
A call refused is refused as its protocol has it, with a
`fleet.gateway.v1.Failure` detail giving the reason: `NO_BOX`, `BOX_GONE`,
`NOT_STARTED`, `NO_SERVICE`, `UNKNOWN_SPEC`, `NO_PACKAGE`, `NAME_TAKEN`,
`NO_IMAGE`, `NO_VOLUME`, `VOLUME_IN_USE` or `NOT_COMPATIBLE`, the last with
the compatibility check's report, a `CheckImageResponse`, a detail too.

The gateway's API, `fleet.gateway.v1` (packages/fleet-protocol/proto/fleet/gateway/v1):

| Method | What it does |
|---|---|
| `Boxes.Create { image, labels, env, maker, grant, revoke, mounts }` | Make a box, stopped, from the image admitted by the name `image`, `default` without it, owned by its caller, a box's owner for a box, for its maker, `maker`, a box its caller manages, else the calling box, else its user, its `parent` the maker; granted its default caps of what its maker holds, those `grant` names, less those `revoke` does, its environment that of each service whose `call` it holds now, and its own, the volumes `mounts` names mounted (docs/fleet-gateway/volumes.md); and give it back. As it starts, it is given the client of each service whose `call` it holds then (docs/fleet-gateway/caps.md). |
| `Boxes.List { labels, all }`, `Boxes.Get { box }` | Every box its caller manages, oldest first, or those whose labels hold each of `labels`, or, `all`, every user's, for a holder of `fleet:boxes.admin`, each without its environment; one box. |
| `Boxes.Start`, `Stop`, `Remove { box }` | A box's life: started, it runs until it is stopped; removed, the boxes made for it, and theirs, are removed first. A holder of `fleet:boxes.admin` stops and removes any user's. |
| `Boxes.Watch { box }` | The box's state, now and at each change, until it is removed or the call is cancelled. |
| `Volumes.Create { labels }`, `List`, `Get`, `Remove { volume }` | The volumes boxes mount: made, listed, and removed once no box mounts them (docs/fleet-gateway/volumes.md). |
| `Images.Check { image }` | The compatibility check of an image Docker has, as it names it: each requirement, met or not, with what it needs and what the image has. |
| `Images.Admit { name, image, description }` | Check an image Docker has, and admit it by `name`, in place of what had it; refused, `NOT_COMPATIBLE`, unless it meets every requirement. |
| `Images.List {}`, `Images.Remove { name }` | The images admitted, `default` first; a name forgotten, the boxes made from it running on. `default` stays. |
| `Services.Stage { name, description, schema, services, package, env, public, caps }` | Stage a service's spec, private or public, a tau backend if it serves tau's API (docs/fleet-gateway/tau.md), with its classes of caps: check it, make its client, keep both; answer its digest, and whether the package is to be uploaded. `tau` and `fleet` are the gateway's own, which none stages. |
| `Services.Upload`, a stream | Take in a package: its digest, then its tar archive. |
| `Services.List { away }` | The services registered now, the gateway's own `tau` and `fleet` among them; and, `away`, the caller's own private ones and the public ones that are not now, as they last were, until each is forgotten. |
| `Services.Forget { name }` | Forget a service not registered now, a client's own, else the public one, with every cap of it held (docs/fleet-gateway/caps.md). |
| `Models.List {}`, `Models.Providers {}` | The models the caller can use now; every provider, and whose credential the caller's calls of it use (docs/fleet-gateway/models.md). |
| `Models.Login { provider, method, public }`, a stream, `Models.Answer { login, prompt, value }`, `Models.Logout { provider, public }` | pi-ai's login of a provider, relayed, keeping the caller's own credential, or the public one, a holder's of `fleet:credentials.public`; an answer to what it asks; a credential dropped. |
| `Models.Usage { since, all }` | What models were used for, by day, user and model: the caller's user's, or, `all`, every user's, for a holder of `fleet:users.admin`. |
| `Caps.List`, `Grant`, `Revoke`, `Create`, `Destroy` | The caps a holder holds, granted and revoked, and a service's instances created and destroyed (docs/fleet-gateway/caps.md). |
| `Users.List {}`, `Add`, `Remove`, `SetAdmin { user }` | The users, those removed among them; one added, removed, or made the admin; a holder's of `fleet:users.admin` ([Users](#users)). |
| `Users.ListTokens { user }`, `CreateToken`, `RemoveToken { user, name }` | A user's tokens, the caller's own without `user`: listed, by name; one made, said this once; one removed. |
| `Sessions.SignIn { with }`, `SignOut`, `WhoAmI`, `SetPassword { password }` | A person's session, signed in to and out of; whose the call is; and its user's password set ([Sessions](#sessions)). |

## Design

- **Two layers.** The domain is `boxes/`, `volumes/`, `images/`, `services/`, `models/`,
  `users/`, `sessions/` and `caps/`; it never sees HTTP. The surface, `http/` with `api/`,
  holds nothing. `FleetGateway` (`gateway.ts`) puts the domain's parts
  together. The surface asks each part directly, such as `gateway.boxes`, and
  the gateway itself for what spans several, such as removing a user. The
  gateway is given its home's paths, its `BoxDriver`, and its `Platform`
  (`platform.ts`: `log`, `now`, `newId`, `newToken` and `after`, a timer that
  keeps nothing alive).
- **Who checks what a caller may do.** A route (`api/`) checks the gateway's
  own caps for what every user shares: images, public credentials, users, and
  what every user used. The domain's classes check the rest themselves:
  `Boxes`, that the caller manages the box, or may list, stop and remove any;
  `Volumes`, that it holds the volume, or may list and remove any; `Services`,
  that it holds a service's `call`, or may serve or forget a public service;
  and `Caps`, who may see and change what a holder holds.
- **A call is looked at, then served** (`http/calls.ts`). What it may do is in
  the database, so what serves it is worked out first, while its body is left
  unread. Then it is served at once, or not at all if its caller has gone
  meanwhile. What is live, such as a service's tunnel, is looked up last, once
  nothing more is awaited.
- **Making and removing a box do not cross** (`boxes/under-way.ts`). Once a box
  is being removed, no box is made for it, or for one made for it. Those being
  made for it are waited for, and removed with it. A gateway that closes waits
  for what is being made or removed, but not for a start.
- **A driver keeps the containers** (`boxes/driver.ts`): it makes, starts,
  stops and removes a box's container, says whether it runs, and runs a
  terminal in it; it keeps the volumes they mount
  (docs/fleet-gateway/volumes.md); and it says where boxes run, which images
  its backend has, and runs a script, and the helper's check, in one, for the
  compatibility check; nothing else. `DockerDriver` runs Docker's CLI: each
  container named by its box's id, labelled `fleet.box` and
  `fleet.label.<key>`, from the image's id, as root, with an init first, the
  image's Node and the helper as the arguments of the image's entrypoint,
  which runs the helper as it runs what it is given, its setup done, or as the
  container's command for an image without one, the image's own command never
  run; the helper told the gateway's socket and its box's token, given through
  Docker's own environment so that it is on no command line, the folder of the
  boxes' socket mounted, and the box's own socket's folder; the helper is
  copied in as it is made, a tar archive at the container's root, `docker cp
  -`, so that an image without `/opt` gets one. A script runs in an image as
  `docker run --rm --user 0 --entrypoint /bin/sh`, and the helper's check in a
  container made as a box's is, on Docker's default network as a box is,
  without the boxes' socket, removed after: the check is of compatibility, not
  of what a script reaches; Docker pulls none. `LocalDriver` makes a box a
  folder here, its layout rooted there, and the helper as built a process
  here, for tests and for trying fleet out; every image is this machine;
  nothing isolates such a box, which its driver says, `isolates` false,
  Docker's true.
- **A box's programs reach the gateway on the box's own socket**
  (`http/server.ts`), their address of it, `$FLEET_ADDRESS`, which the
  gateway serves, in a folder of the box's under its home,
  `box-sockets/<id>/`, which the box alone mounts, at `/run/fleet/box`:
  which socket a call came on says which box it is from, so it says no
  token, and every program in the box may call as the box, the box being
  its own. One routing serves a client's call and a box's alike, each as
  its principal's (`users/principal.ts`): a box's services, and, for a box
  holding `fleet:call`, what a client reaches, as the box; the socket takes no
  tunnel, so no box serves a service. The domain makes the folder as the box is made,
  before its container, which mounts it, and removes it with the box
  (`boxes/sockets.ts`); the surface serves the socket in it, a
  `SocketServer`, which the domain asks to open each box's as the surface
  starts and as a box is made, and to close it as the box is removed. A folder is mounted, not the socket,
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
  checked again as a box is made from it. `default` is the image
  `fleet-gateway --image` names, `node:26.9.0-trixie` without it, which the gateway
  admits as it opens, saying in its log why if it cannot, and again as a
  box needs it, once Docker's image by that name, or what the check asks,
  is not what it was admitted as.
- **The helper is the gateway's** (`boxes/helper.ts`): fleet-box as installed
  beside it, staged in the store for the boxes' platform with what it
  depends on, none of it native, as the gateway starts, and copied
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
- **A box's services are those whose `call` it holds as it starts**, each as
  it is registered then, or was last (docs/fleet-gateway/caps.md). Its tree
  (`boxes/contents.ts`) is made from them, and named by the digest of what it
  is made from, its image's facts with its services, so one whose services
  change is given its tree again as it next starts: each client in
  `node_modules/@fleet/<name>`, or the package that is a service's client
  linked by its name, with what the made clients import, fleet-service-client,
  staged from the gateway's own install, so the clients and what they import
  never drift apart and no image holds them; each service's own package in
  `services/<name>`, its commands linked in `bin`, made executable; and the
  box's README, `README.md`: fleet's part, what the box runs, its image as its
  record has it, its name, reference and description, the volumes it mounts,
  and what every box has, as the compatibility check holds an image to, root,
  Node, with its version and path, `/bin/sh`, `kill`, `bash` and `tar`, then
  what the box's `/fleet` holds and how a program reaches a service, then each
  service's part, as its spec, its schema's comments and its commands say it,
  shown as it is, no client's words beside them. The helper installs it at
  `/fleet` as the box first starts. The gateway keeps its digest in the box's
  record, removed before an install and written after it, so a tree cut short
  is installed again, as is one a later gateway makes otherwise. Its
  environment is its services' as it is made, then its creator's, given the
  container as it is made.
- **The gateway's own services, `tau` and `fleet`** (`own/`,
  `api/tau.ts`), are served in its process: `tau`, tau's router in front
  of the caller's tau backends, which it calls over each backend's
  tunnel, as from the call's caller (docs/fleet-gateway/tau.md); `fleet`,
  its own API, to a box's programs, as the box
  (docs/fleet-gateway/fleet.md). Each spec is staged as any service's, as
  the gateway starts, its package tau's, or the fleet SDK's, as installed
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
  attempt holds a lane, and its usage is kept
  (docs/fleet-gateway/models.md).
- **When a box runs is its creator's to say.** A box runs from its start
  until it is stopped, or removed; the gateway starts and stops none of its
  own accord, and a call of a box's API needs the box started, which the
  call does not do. Whatever its creator knows of what uses the box, such as
  dsh-tau's idle stop (https://github.com/TauFleet/dsh-tau/blob/dev/docs/dsh-tau/runs.md), is its creator's.
- **One operation at a time.** A box's operations, a start, a stop, a
  removal, run one after another; calls of its API run as they come. A start
  that still waits for its helper is given up when the box is removed.
- **A box's record comes first** (`boxes/factory.ts`). One transaction checks
  that the box's owner is there and what it is asked to hold, writes its
  record, and grants its caps, its environment worked out from them, so there
  is no box without its caps, nor caps of none; its container is made after
  it, and removed before the record is, so a gateway that dies on the way
  leaves a record without a container, a box gone, never a container no
  record knows. A container that cannot be made has its record deleted.
- **A box gone.** A box whose container is not there when it is asked to
  start fails with `BOX_GONE`, and is `GONE`: the gateway does not make it
  again, since only its maker knows what was in it.
- **A gateway started later** has what its database keeps, the boxes, the
  users, the caps and the specs among it; a running box's helper and a service's server dial
  it again on their own, the server staging its spec again if the gateway
  has it no more.
- **When the gateway stops**, its boxes run on, their helpers dialing the
  next gateway, but a driver's whose boxes cannot outlive it, as
  `LocalDriver`'s, which it ends as it closes (`BoxDriver.close`). Its
  surface is closed first, then the gateway, `FleetGateway.close`, which
  waits for what it does unasked, admitting its own image and taking boxes
  as started, and closes its database last.

## The store

The store, `store/` in the home, keeps trees, each a folder named by its
digest, so that the same tree is kept once (`store/store.ts`). A tree comes in
whole or not at all, and never changes. The database records which there are.

Each upgrade of a service, or of the gateway, leaves the specs and the trees of
before it. The gateway deletes those that nothing uses as it starts
(`store/unused.ts`). What is used:

- **A spec** is used if a service declared its caps with it last, whether the
  service is registered or away, and whatever its id; or if it is one of the
  gateway's own services', as it is now.
- **A tree** is used if it is the gateway's helper, or the helper a box was made
  with; if it is what the clients import; or if it is the package or the client
  of a spec that is used.

Everything else goes, the records first, in one transaction, then the folders.
So does a folder that has no record, as a gateway that died may leave one. A
folder that cannot be deleted is said in the log, and is left for the next
start.

It is done before the gateway is served, since a server may later have staged a
spec, or uploaded a package, that nothing refers to yet. A server that dials
with a spec that went stages it again. The gateway first stages its helper and
its own services' packages, to know that they are used. If it cannot, as while
Docker is down, it says so in its log, deletes nothing, and starts all the same;
then each is staged as it is first needed.

## The database

The gateway keeps its records in one SQLite database, `fleet.db` in its home,
through node:sqlite, its queries Kysely's:

| Table | What it holds | Its record store |
|---|---|---|
| `users` | The users, those removed too. | `users/records.ts` |
| `tokens` | The users' tokens, by their hashes. | `users/records.ts` |
| `passwords` | The users' passwords, by their hashes. | `sessions/records.ts` |
| `sessions` | The sessions signed in, by their secrets' hashes. | `sessions/records.ts` |
| `usage` | Each attempt at a models' provider, its tokens and their cost. | `models/records.ts` |
| `boxes` | The boxes, as they were made. | `boxes/records.ts` |
| `lineage` | The boxes each box was made for, on up. | `boxes/records.ts` |
| `volumes` | The volumes. | `volumes/records.ts` |
| `mounts` | The volumes each box mounts, and where. | `boxes/records.ts` |
| `cap_spaces` | The services that declared caps. | `caps/space-records.ts` |
| `cap_classes` | The classes of caps each declares, with their defaults. | `caps/space-records.ts` |
| `caps` | The caps there are to hold, instances among them. | `caps/cap-records.ts` |
| `grants` | Who holds each cap. | `caps/cap-records.ts` |
| `images` | The images admitted. | `images/records.ts` |
| `specs` | The services' specs, as staged. | `services/records.ts` |
| `trees` | Which trees the store has. | `store/records.ts` |
| `installation` | The installation's id, which some of pi-ai's logins say. | `installation/records.ts` |

What each column holds is said in `db/schema.ts`, and what must hold of them,
the references, the unique indexes and the checks, in `db/migrations.ts`.

- **One process has it open**, on one connection, from before the gateway
  reads anything else of its home until it is closed: a second gateway on
  the home fails to start, saying that one runs, and so does any other
  program that opens the file meanwhile.
- **What it said it kept survives a loss of power.** The store's trees may
  not. A tree's files are written before its row is, but the gateway does not
  wait for the disk to have them. So a tree that came in just before the power
  was lost may have its row and be damaged.
- **SQL is in the record stores alone.** Each store is beside what it is of. It
  takes and gives records, and decides nothing; what follows from them is
  decided by the classes that use it. What must always hold is the schema's to
  say: there is one admin at most; a cap is granted a holder once; and what goes
  with a thing is deleted with it, as a box's grants with the box.
- **It is read each time it is asked**, and mirrored nowhere, except that the
  gateway keeps each box's record, as it was made, beside the box.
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
  `db/schema.ts`. A step that any database one means to keep has had, a
  release's or a checkout's, is never changed: that database would not have
  the change. SQLite changes little of a table that is there: a step makes a
  new one, copies the rows, drops the old and renames the new. Foreign keys
  are off as steps run, so that the drop takes no rows that refer to it
  along, and are checked before the step is kept.

## Not yet

- The boxes' socket is reachable from every box, each box's helper known
  by its token alone, which gives it what its box holds; a
  token one box leaks lets another take its tunnel. Each box's helper is to
  dial a socket of its own, in the folder that box alone mounts, so that
  the socket says the box, as a box's own socket does for its programs,
  and boxes carry no token.
- Anyone who reaches the TCP port may have it hash passwords one after another,
  which keeps others from signing in with theirs meanwhile; tokens and sessions
  there are go on.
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
added the admin me, init, and wrote /home/me/.config/fleet/config.yaml, which reaches /home/me/.fleet/fleet.sock as me
$ fleet-gateway
fleet: serving on /home/me/.fleet/fleet.sock, and to its boxes on /home/me/.fleet/gateway/gateway.sock
fleet: admitted node:26.9.0-trixie as the image default, Node v26.9.0 at /usr/local/bin/node
fleet: registered the private service notes of me, its spec df25104f81f2
fleet: created box-2ba2a3b021b9ddef for me who=me
fleet: removed box-2ba2a3b021b9ddef
```
