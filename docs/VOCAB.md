# Vocabulary

The names fleet gives things, what each means, and the names it no longer
uses. fleet's docs and code use these, and no others.

## The gateway and its boxes

| Name | What it is |
|---|---|
| **gateway** | The one process everything dials: it keeps the boxes and their lifetime, takes in the services that plug into it, and carries each call to where it goes, a box's to its helper, a service's to its server. `fleet-gateway` runs it, `@sleepymug/fleet-gateway`'s command. |
| **host** | The machine the gateway runs on. A **host path** is a path there, as `box.putPath` names one. |
| **fleet home** | The gateway's folder on the host, `$FLEET_HOME` or `~/.fleet`: its sockets, its boxes' records, its specs, its store and the TAUs registered with it; the gateway's alone, which no client reads or names. |
| **clients' socket** | `fleet.sock` in the fleet home, its owner's alone, on which harnesses and fleet servers reach the gateway. |
| **address** | Where a client reaches the gateway, all it knows of it but its token, which comes with it: `$FLEET_ADDRESS`, a socket's path or the URL of its TCP port, `http://host:port` or `https://host:port`; or its client config's; or `~/.fleet/fleet.sock`, the clients' socket of a gateway in its default home. |
| **gateway config** | The gateway's config file, YAML, `~/.config/fleet-gateway/config.yaml` or `$FLEET_GATEWAY_CONFIG`: its home, TCP port, certificate, image, driver and authenticator; apart from the fleet home, which keeps its state. |
| **client config** | A client's config file, YAML, `~/.config/fleet/config.yaml` or `$FLEET_CONFIG`: the gateway's address, and the user's token, the file then its owner's alone. |
| **TCP port** | Where the gateway serves its clients beside its socket, if `--listen` asks, plain or TLS. |
| **principal** | Who a client's call is from, as the gateway finds it before the call goes anywhere: the user of the token it says, every call's, on the socket and over TCP alike. |
| **user** | A client known by a token it says, with an id and a role, `admin`, which does everything, or `user`, which reaches the boxes it made alone. |
| **token** | A user's secret, said as a call's bearer, which the authenticator knows the user of. Not a box's token, which the helper says. |
| **authenticator** | What finds the user a token is of, given to the gateway: the file one, `users.json` in the fleet home, or another. |
| **owner** (of a box) | The user that made it, which the box is stamped with. |
| **boxes' socket** | `gateway/gateway.sock` in the fleet home, mounted in every box at `/run/fleet/gateway`, on which the helpers reach the gateway, their tunnels alone. |
| **box's socket** | A box's own socket, `box-sockets/<id>/services.sock` in the fleet home, which the gateway serves, mounted in that box alone, as the services socket; the gateway knows the box by it. |
| **gateway API** | `fleet.gateway.v1`, the gateway's own calls: `Boxes`, which makes, lists, starts, stops, watches and removes boxes, `Images`, which checks, admits, lists and forgets images, and `Services`, which stages and lists services. |
| **box** | A container the gateway made, with the helper in it while it runs: its id, `box-` and 16 hex digits, its labels, its environment, and its services, fixed when it is made. |
| **box token** | A box's secret, 32 random bytes, which the gateway gives its container as `$FLEET_BOX_TOKEN`, keeping only its hash: the helper says it on its tunnel and on each call it carries, and the gateway knows the box by it alone. A box's id is a name, which others see; its token, no one else. |
| **driver** | What keeps a box's container for the gateway, making, starting, stopping and removing it: Docker's, or a local folder's, for trying fleet out. |
| **image** | What a box runs, one its backend has, such as Docker's: the task's tools, with Node 22.18 or later; the gateway copies the helper in. |
| **admitted image** | An image the gateway admitted by a name, which a box is made with, once it passed the compatibility check; kept by its id then. `default`, the gateway's own, `node:26.9.0-trixie` unless `fleet-gateway --image` names another. |
| **compatibility check** | What an image must have for a box to run it, as requirements, each met or not: the boxes' platform, `/bin/sh`, `kill`, `bash` and Node 22.18 or later on its PATH, and the helper running on it as a box runs it, through the image's entrypoint if it has one, as root, given its variables. |
| **helper** | fleet's process in a running box, its command, or its entrypoint's arguments, which the entrypoint runs: it dials the gateway, and serves the box API over its tunnel. |
| **box API** | `fleet.box.v1`, a box's calls, which its helper serves, but its terminals, which the gateway does: `Box`, its processes, terminals and files, and `Provision`, which the gateway alone asks. |
| **tunnel** | A connection a helper or a fleet server dials to the gateway, a WebSocket at `/fleet/tunnel`, over which the gateway then calls the dialer: what lets the gateway, which dials nothing, reach either on a machine of its own. |
| **labels** | What a box's creator says of it, keys and values, which the gateway keeps, lists boxes by, and tells a fleet server with each call from the box. |
| **harness** | A client of the gateway that makes boxes and runs agents in them, such as dsh-tau. |
| **fleet SDK** | `@sleepymug/fleet`, what harnesses and fleet servers talk to the gateway with: `Fleet`, its boxes, each a `FleetBox`, and `fleet.serve`, which registers a service; and `fleet`, the command, built on it. |

## Services

| Name | What it is |
|---|---|
| **service** | Something a box's programs call, plugged into the gateway by its name: its schema, its fleet server, its client, and, if it has one, its package. |
| **fleet server**, **server** | The process that registers a service with the gateway, and serves its calls over its tunnel: fleet-notes for notes, dsh, through dsh-tau, for a TAU runner. **Server** alone where it cannot be taken for another. |
| **mode** | How a service is served: **private**, by default, its server's user's alone, its name that user's, reached from that user's boxes and told the box; or **public**, an admin's to serve, its name the gateway's, reached from every box and told the user too. |
| **spec** | What a fleet server stages: the service's name, description, schema, the protobuf services it serves, its package's digest, its environment and its kind, kept by the gateway under its digest. |
| **kind** | What more the gateway does with a service than carry its calls, as its spec says: nothing, for a **plain** one; list the agents of an **arun backend** and carry their runs to it; run TAUs on a **TAU runner**. |
| **staging** | A fleet server giving the gateway its spec, `Services.Stage`, and its package, if the gateway lacks it; staging alone registers nothing. |
| **registration** | A service plugged in, served by its fleet server, for as long as the server's tunnel lasts; one server a name. |
| **caller** | Who a call to a service is from, as the gateway tells the service's server: a box, with its id and labels as the gateway knows them, never as the box says, or a client. |
| **failure** | Why the gateway refused a call, its **reason**, as `NO_BOX` or `NO_SERVICE`, given with the call's error. |
| **store** | `store/` in the fleet home, where the gateway keeps trees by their digests: services' packages, their clients, and what the clients import. |
| **package** | A node package of a service's own, which the gateway puts in each box made with the service, at `/fleet/services/<name>`. |
| **command** | A program of a service's package, its `bin`, linked in `/fleet/bin`, first on the PATH of every process in a box made with the service, with what it does, in a sentence, if the service's spec says. |
| **provisioning** | The gateway giving a box its services' tree at `/fleet` as it first starts, before anything else uses it. |
| **services socket** | `/run/fleet/box/services.sock` in a box, `$FLEET_SERVICES_SOCKET`, on which the box's programs reach every service: the box's socket, the gateway's. |

## Agents

| Name | What it is |
|---|---|
| **agent** | What does a task for a caller, with the files and args the caller gives it, as arun has it (https://github.com/TauFleet/arun/blob/dev/docs/spec/index.md), by its name: an arun backend's, or a TAU registered with the gateway. |
| **`tau`**, the gateway's own service | The service the gateway serves itself, at `/services/tau/`, which calls agents: arun's `Agents` and `Runs`, and tau's `Taus` and `Registry`; tau's fleet adaptor calls it, and a box made with it has tau's package. No server serves it. |
| **arun backend** | A service of that kind: it serves arun's API, `arun.v1.Agents` and `arun.v1.Runs`, and the service `tau` lists its agents, as the caller's names resolve, and carries their runs to it. |
| **TAU runner** | An arun backend that serves `tau.v1.Taus` too, which runs the TAUs registered with the gateway and those a call brings; one of each user's, and one public. |
| **registered TAU** | A TAU the gateway keeps as an agent, by a name, `taus/<name>/` in the fleet home, any user's to register, run and drop, which the TAU runner runs. |
| **run id** | A run's id as the service `tau` gives it: its backend's name and the backend's own id, `<backend>/<id>`. |

## Calls

| Name | What it is |
|---|---|
| **schema** | A service's protobuf definition, which its fleet server stages as a descriptor set: its methods and messages, with their comments. |
| **method** | One call a service takes: a request, and its reply, either of them a stream for a streaming method. |
| **client** | What the gateway makes from a service's schema and puts in each box made with it, `@fleet/<name>` in `/fleet/node_modules`: a constant whose methods call the service, taking and giving plain objects, and its declarations, `index.d.ts`, whole in one file, for whoever writes a program to read; or, for a service adapted to fleet, its package, by the package's own name. |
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
| service socket, one a service in a box | The services socket, one for every service. |
| service folder, `/opt/fleet/services/<name>` | The client, in `/fleet/node_modules/@fleet/<name>`, and the package, in `/fleet/services/<name>`. |
| `/opt/fleet/README.md` | The box README, `/fleet/README.md`; `/opt/fleet` holds the helper alone. |
| `tau`, the service dsh-tau served | The gateway's own service `tau`; dsh-tau serves a TAU runner. |
