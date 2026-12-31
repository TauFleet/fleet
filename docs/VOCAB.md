# Vocabulary

The names fleet gives things, what each means, and the names it no longer
uses. fleet's docs and code use these, and no others.

## The gateway and its boxes

| Name | What it is |
|---|---|
| **gateway** | The one process everything dials: it keeps the boxes and their lifetime, takes in the services that plug into it, and carries each call to where it goes, a box's to its helper, a service's to its server. `fleet-gateway` runs it, `@sleepymug/fleet-gateway`'s command. |
| **host** | The machine the gateway runs on. A **host path** is a path there, as `box.putPath` names one. |
| **fleet home** | The gateway's folder on the host, `$FLEET_HOME` or `~/.fleet`: its database, its sockets, its store, and its models' credentials; one gateway's alone, which no client reads or names. |
| **database** | `fleet.db` in the fleet home, SQLite's, where the gateway keeps its records: its users, their passwords, tokens and sessions, its boxes, the caps held, what models were used for, the images admitted, the services' specs, and which trees its store has (docs/fleet-gateway/index.md#the-database). |
| **clients' socket** | `fleet.sock` in the fleet home, its owner's alone, on which harnesses and fleet servers reach the gateway. |
| **address** | Where a client reaches the gateway, all it knows of it but its token, which comes with it: `$FLEET_ADDRESS`, a socket's path or the URL of its TCP port, `http://host:port` or `https://host:port`; or its client config's; or `~/.fleet/fleet.sock`, the clients' socket of a gateway in its default home. |
| **gateway config** | The gateway's config file, YAML, `~/.config/fleet-gateway/config.yaml` or `$FLEET_GATEWAY_CONFIG`: its home, TCP port, certificate, image and driver, and its models' lanes, retries, stall time, custom providers and overrides of pi-ai's own models; apart from the fleet home, which keeps its state. |
| **client config** | A client's config file, YAML, `~/.config/fleet/config.yaml` or `$FLEET_CONFIG`: the gateway's address, and the user's token, the file then its owner's alone. |
| **TCP port** | Where the gateway serves its clients beside its socket, if `--listen` asks, plain or TLS. |
| **principal** | Who a call is from, as the gateway finds it before the call goes anywhere: a client's, the user of the token it says, or of the session its browser does, on the socket and over TCP alike; a box's program's, the box, by the socket it came on, its owner's; a holder, which does what it holds. |
| **user** | A client known by a token it says, by its id, which reaches what is its own alone, its boxes, its private services and its credentials, as its caps let it. |
| **admin** | The one user granted the caps whose classes grant the admin, as those that change what every user shares, the images admitted, the public services and the public credentials, and `fleet:users.admin`, managing the users: first the one `fleet-gateway init` makes, then whom `fleet user admin` names (docs/fleet-gateway/index.md#users). |
| **cap** | What a holder may do, one of a service's classes: `<service>:<class>`, singular, or `<service>:<class>/<param>`, an instance, its service by its name as the holder's user's names resolve (docs/fleet-gateway/caps.md). |
| **holder** | Who holds caps: a user, as its clients call, or one of its boxes, as the box's programs do. |
| **class** (of caps) | A kind of cap a service's spec declares: **singular**, one cap, with its defaults, whom it is granted as each is made, the admin, a user, a box whose maker holds it; or **parameterized**, a cap of each param, an **instance**, which the service's server creates and destroys. |
| **grant**, **revoke** | A cap given a holder, written as it is given, by a class's defaults as the holder is made or the class first declared, by a box's manager, or by the cap's service's server; and taken from it. |
| **`call`** | The class every service has, the fleet SDK's `DEFAULT_CALL` unless its definition says another: calling the service, which the gateway checks, and having its client in a box. |
| **hold** (a volume) | Hold its `fleet:volume/<id>`: list it, make boxes that mount it, and remove it; a box that mounts one need not hold it. |
| **maker** (of a box) | The box it was made for, which its caller manages, or the calling box, or its user: what bounds the box's defaults, and whose line is granted its `fleet:box/<id>`. |
| **line** (of a holder) | The holder, the boxes it was made for, on up, and its user, each granted an instance created for the holder. |
| **manage** (a box) | Hold its `fleet:box/<id>`: drive it, and grant it caps and revoke them; a user manages its boxes, a box those made for it, on down. |
| **token** | A user's secret, said as a call's bearer, by which the gateway knows the user, keeping its hash alone; each has a name, among its user's, and is made with `fleet token create`. Not a box's token, which the helper says. |
| **password** | What a person signs in with, its user's own to set, of which the gateway keeps a hash. |
| **session** | What a person signed in to, in a browser, which keeps its secret as a cookie: its calls are its user's, as those that say a token are (docs/fleet-gateway/index.md#sessions). |
| **web UI** | `@sleepymug/fleet-web`, a person's way to manage what the gateway keeps, a client of the gateway's API that the gateway serves on its TCP port, at `/ui/` (docs/fleet-web/index.md). |
| **owner** (of a box) | The user that made it, which the box is stamped with. |
| **boxes' socket** | `gateway/gateway.sock` in the fleet home, mounted in every box at `/run/fleet/gateway`, on which the helpers reach the gateway, their tunnels alone. |
| **box's socket** | A box's own socket, `box-sockets/<id>/fleet.sock` in the fleet home, which the gateway serves, mounted in that box alone at `/run/fleet/box/fleet.sock`, `$FLEET_ADDRESS` for its programs, their address of the gateway; the gateway knows the box by it. |
| **parent**, **lineage** (of a box) | The box a box was made from, by a program of that box's, and that box's lineage, on up, which a service is told of a call from the box; removing a box removes those it made. |
| **gateway API** | `fleet.gateway.v1`, the gateway's own calls: `Boxes`, which makes, lists, starts, stops, watches and removes boxes, `Volumes`, which makes, lists and removes volumes, `Images`, which checks, admits, lists and forgets images, `Services`, which stages, lists and forgets services, `Models`, which lists models and providers, logs in to and out of providers, and sums what was used, `Caps`, which lists, grants and revokes caps, and creates and destroys instances, `Users`, which lists, adds and removes users and their tokens, and moves the admin, and `Sessions`, which people sign in and out with, and set their passwords. |
| **box** | A container the gateway made, with the helper in it while it runs: its id, `box-` and 16 hex digits, its labels, its environment, its caps, and the clients of the services whose `call` it holds. |
| **box token** | A box's secret, 32 random bytes, which the gateway gives its container as `$FLEET_BOX_TOKEN`, keeping only its hash: the helper says it on its tunnel and on each call it carries, and the gateway knows the box by it alone. A box's id is a name, which others see; its token, no one else. |
| **volume** | A folder the box backend keeps, which boxes mount, and which outlives them: its id, `vol-` and 16 hex digits, its labels and its owner; removed only while no box mounts it (docs/fleet-gateway/volumes.md). |
| **mount** | A volume in a box, at a path of its own, to read and write or to read alone, from when the box is made until it is removed. |
| **driver** | What keeps a box's container for the gateway, making, starting, stopping and removing it, and the volumes boxes mount: Docker's, or a local folder's, for trying fleet out. |
| **image** | What a box runs, one its backend has, such as Docker's: the task's tools, with Node 22.18 or later; the gateway copies the helper in. |
| **admitted image** | An image the gateway admitted by a name, which a box is made with, once it passed the compatibility check; kept by its id then. `default`, the gateway's own, `node:26.9.0-trixie` unless `fleet-gateway --image` names another. |
| **compatibility check** | What an image must have for a box to run it, as requirements, each met or not: the boxes' platform, `/bin/sh`, `kill`, `bash`, `tar` and Node 22.18 or later on its PATH, and the helper running on it as a box runs it, through the image's entrypoint if it has one, as root, given its variables. |
| **helper** | fleet's process in a running box, its command, or its entrypoint's arguments, which the entrypoint runs: it dials the gateway, and serves the box API over its tunnel. |
| **box API** | `fleet.box.v1`, a box's calls, which its helper serves, but its terminals, which the gateway does: `Box`, its processes, terminals and files, and `Provision`, which the gateway alone asks. |
| **tunnel** | A connection a helper or a fleet server dials to the gateway, a WebSocket at `/fleet/tunnel`, over which the gateway then calls the dialer: what lets the gateway, which dials nothing, reach either on a machine of its own. |
| **labels** | What a box's creator says of it, keys and values, which the gateway keeps, lists boxes by, and tells a fleet server with each call from the box. |
| **harness** | A client of the gateway that makes boxes and runs agents in them, such as dsh with dsh-tau and a harness on it, as dsh-taf. |
| **fleet SDK** | `@sleepymug/fleet`, what harnesses and fleet servers talk to the gateway with: `Fleet`, its boxes, each a `FleetBox`, `fleet.models`, its models, and `fleet.serve`, which registers a service; and `fleet`, the command, built on it. |

## Services

| Name | What it is |
|---|---|
| **service** | Something a box's programs call, plugged into the gateway by its name: its schema, its fleet server, its client, and, if it has one, its package. |
| **fleet server**, **server** | The process that registers a service with the gateway, and serves its calls over its tunnel: fleet-notes for notes, dsh, through dsh-tau, for a tau backend. **Server** alone where it cannot be taken for another. |
| **id** (of a service) | Which service it is, of those served by its name, as its server gives it, or none: with its name, what a cap is of (docs/fleet-gateway/caps.md). |
| **mode** | How a service is served: **private**, by default, its server's user's alone, its name that user's, reached from that user's boxes and told the box; or **public**, a holder's of `fleet:services.public` to serve, its name the gateway's, reached from every box and told the user too. |
| **spec** | What a fleet server stages: the service's name, description, schema, the protobuf services it serves, its package's digest, its environment and its classes of caps, kept by the gateway under its digest. |
| **staging** | A fleet server giving the gateway its spec, `Services.Stage`, and its package, if the gateway lacks it; staging alone registers nothing. |
| **registration** | A service plugged in, served by its fleet server, for as long as the server's tunnel lasts; one server a name. |
| **away**, **forgotten** (of a service) | Not registered now, its spec and its caps kept for when it is back; and dropped, with every cap of it, as a client says it will not be, `Services.Forget`. |
| **caller** | Who a call to a service is from, as the gateway tells the service's server: a box, with its id and labels as the gateway knows them, never as the box says, or a client; and the caps it holds of the service. |
| **failure** | Why the gateway refused a call, its **reason**, as `NO_BOX` or `NO_SERVICE`, given with the call's error. |
| **store** | `store/` in the fleet home, where the gateway keeps trees by their digests: services' packages, their clients, and what the clients import. |
| **package** | A node package of a service's own, which the gateway puts in each box holding the service's `call`, at `/fleet/services/<name>`. |
| **command** | A program of a service's package, its `bin`, linked in `/fleet/bin`, first on the PATH of every process in a box holding the service's `call`, with what it does, in a sentence, if the service's spec says; one service's alone of those a user reaches. |
| **provisioning** | The gateway giving a box its services' tree at `/fleet` as it first starts, before anything else uses it. |
| **`fleet`**, the gateway's own service | The gateway's API's client, which a box holding `fleet:call` has: the fleet SDK's package, the `fleet` command and SDK, which reach the gateway on the box's socket, as the box, of its owner's. No server serves it. |

## Agents

| Name | What it is |
|---|---|
| **agent** | What does a task for a caller, with the files and args the caller gives it, as tau has it (https://github.com/TauFleet/tau/blob/dev/docs/spec/index.md), by its name: a tau backend's. |
| **`tau`**, the gateway's own service | The service the gateway serves itself, at `/services/tau/`, which calls agents: tau's `Agents` and `Runs`, served by tau's router in front of the caller's tau backends; a box holding `tau:call` has its client, tau's package, the `tau` command and SDK. No server serves it. |
| **tau backend** | A service whose spec says it serves tau's API, `tau.v1.Agents` and `tau.v1.Runs`: the service `tau` lists its agents, as the caller's names resolve, if the caller holds its `call`, and carries their runs to it, each as from the caller. |
| **run id** | A run's id as the service `tau` gives it, tau's router's: its backend's name and the backend's own id, `<backend>/<id>`. |

## Models

| Name | What it is |
|---|---|
| **model** | What the gateway calls for a user, through pi-ai, which it runs: its id `<provider>/<id>`, as a call names it, and pi-ai's description of it. |
| **provider** | Who serves models, as pi-ai has it, by its name, which its models' ids begin with: one of pi-ai's own, or a **custom provider**, which the gateway config names, as pi's `models.json` has one. |
| **credential** | What a provider's calls are made with, as pi-ai keeps it, an API key or an OAuth token, one a provider in each scope: a user's **own**, which its calls use, else the **public** one, set by a holder of `fleet:credentials.public`, or what the gateway's environment gives; kept in the fleet home. |
| **login** | pi-ai's way of having a credential of a provider, run by the gateway, what it tells and asks relayed to the client: an API key, or OAuth. |
| **pi-messages** | pi-ai's own wire, which the gateway serves at `/models/messages`: a call of a model as JSON, its response a stream of pi-ai's events, with a heartbeat while it waits. |
| **model failure** | Why a call of a model failed, a `ModelFailure` on its `error` event: a Connect code's name, a reason, whether its caller may try again, and how many **attempts** the gateway made; not the **failure** of a refused call. |
| **lane** | What an attempt at a model's provider holds while its response streams, one of the gateway config's `lanes`, one pool for every user's calls, first come first served. |
| **attempt** | One request of a call of a model to its provider; the gateway makes another, as its `retry` says, while none of the response has reached the caller, and the failure that ends a call says how many it made. |
| **usage** | An attempt's tokens and their cost, as pi-ai reports them, kept in the database with the user, the run, the provider, the model, the attempt and how it ended. |

## Calls

| Name | What it is |
|---|---|
| **schema** | A service's protobuf definition, which its fleet server stages as a descriptor set: its methods and messages, with their comments. |
| **method** | One call a service takes: a request, and its reply, either of them a stream for a streaming method. |
| **client** | What the gateway makes from a service's schema and puts in each box holding its `call`, `@fleet/<name>` in `/fleet/node_modules`: a constant whose methods call the service, taking and giving plain objects, and its declarations, `index.d.ts`, whole in one file, for whoever writes a program to read; or, for a service adapted to fleet, its package, by the package's own name; or another's, which its spec names. |
| **plain object** | A message as a client takes and gives it: its fields by their JSON names, bytes a `Uint8Array`, a 64-bit integer a number, an enum its value's name, a Timestamp a `Date`. |
| **fleet-service-client** | What every client imports, which turns plain objects into messages and back, by the schema the client embeds, and calls the service; its `serviceTransport(name)` reaches a service from a box, or as a client of the gateway, which a package that is its service's client calls through. |
| **box README** | `/fleet/README.md`, which says what services the box has, how a program calls them, and their commands, each with what it does. |

## Names no longer used

| Name | What took its place |
|---|---|
| fleet host, host, for the process `fleet-gateway` runs | The gateway; host is the machine alone. |
| `$FLEET_SOCKET`, the gateway's address | `$FLEET_ADDRESS`, a socket's path or a URL. |
| `fleet serve`, the gateway's command | `fleet-gateway`; `fleet` is its clients' alone. |
| fleet-sdk, the SDK's package | `@sleepymug/fleet`, the fleet SDK; the gateway is `@sleepymug/fleet-gateway`. |
| gateway, for a service's process on the host | Its fleet server. |
| the means of calling a service | Its client, and its package. |
| channel, a box's connection to the gateway | The helper's tunnel. |
| endpoint, a fleet server's socket on the host | The server's tunnel: the gateway dials nothing. |
| preamble, the line the gateway wrote first to an endpoint | The caller, which the gateway tells a server with each call. |
| service socket, one a service in a box | The box's socket, one for every service. |
| services socket, `/run/fleet/box/services.sock`, `$FLEET_SERVICES_SOCKET` | The box's socket, `/run/fleet/box/fleet.sock`, `$FLEET_ADDRESS`, the box's programs' address of the gateway. |
| `@fleet/tau`, the client made from `tau`'s schema | tau's package, `@sleepymug/tau`, the client of the gateway's own `tau`. |
| service folder, `/opt/fleet/services/<name>` | The client, in `/fleet/node_modules/@fleet/<name>`, and the package, in `/fleet/services/<name>`. |
| `/opt/fleet/README.md` | The box README, `/fleet/README.md`; `/opt/fleet` holds the helper alone. |
| `arun`, the gateway's own service, arun's API, `arun.v1`, and its package, `@sleepymug/arun` | `tau`, the gateway's own service, which calls the agents of tau backends; tau's API, `tau.v1`; and tau's package, `@sleepymug/tau`, which arun was merged into. |
| kind, of a service: plain, tau backend, TAF runner | Nothing: a service is a tau backend when it serves tau's API, and what more it does is its own. |
| a box made with a service, `CreateBoxRequest.services`, `fleet box create --service` | A box holding the service's `call` (docs/fleet-gateway/caps.md), `grant` and `revoke` as it is made, and `fleet caps grant` and `revoke` after. |
| role, `admin` and `user`, `needAdmin` | Caps: the admin is a user its classes' defaults grant more, `fleet:images.admin`, `fleet:services.public`, `fleet:credentials.public` and `fleet:users.admin`. |
