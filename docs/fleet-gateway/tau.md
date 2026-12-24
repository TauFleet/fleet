# fleet/tau

The gateway's own service, `tau` (docs/fleet-gateway/index.md), which calls
agents: those of the **tau backends** the caller reaches, the services that
serve tau's API, `tau.v1.Agents` and `tau.v1.Runs`
(https://github.com/TauFleet/tau/blob/dev/docs/spec/rpc.md), each run carried
to the backend its agent is of. tau's router does it
(https://github.com/TauFleet/tau/blob/dev/docs/spec/router.md), in front of
the caller's tau backends, each its upstream by its service's name. Of
agents, the gateway knows tau's API, through its package, and runs none
itself.

## Provides

The service `tau`, at `/services/tau/` on the clients' socket and each
box's own, served by the gateway, which no server may serve, a public
service of the gateway's own: tau's `Agents` and `Runs`, as tau's spec
says, each request checked as tau's routes check one from a client they do
not trust, and served by tau's router, for a caller holding `tau:call`
(docs/fleet-gateway/caps.md).

| Method | What the gateway does |
|---|---|
| `Agents.List` | Lists the agents of every tau backend the caller reaches, by name, one whose name several give by its qualified name, `<backend>:<name>`, and what the list is missing, as a backend that is away. |
| `Agents.Describe` | Describes the agent of the name, asking each backend, or, for a qualified name, the one it names. |
| `Runs.Submit` | Starts a run of the agent of the name on its backend, its id `<backend>/<id>`. |
| `Runs.Status`, `Result`, `Trace`, `Release` | Carries the call to the backend the run's id names. |
| `Runs.List` | Lists the runs of every tau backend the caller reaches, and what the list is missing. |

A service is a tau backend when its spec says it serves both
`tau.v1.Agents` and `tau.v1.Runs` (docs/fleet-gateway/services/index.md):
its schema and routes tau's, `descriptors()` and `routes(backendOf)` of
`@sleepymug/tau/rpc`, whose `TAU_API` names both and whose
`isTauBackend(services)` says whether a service serves them
(https://github.com/TauFleet/tau/blob/dev/docs/spec/rpc.md). It is a service as any other besides: its calls reach
it at its own path too.

A box holding `tau:call` (docs/fleet-gateway/caps.md) has tau's package, `@sleepymug/tau`, as installed
beside the gateway, its client, as a client of the gateway has it: the
`tau` command, and tau's SDK, whose default client calls agents through
tau's fleet adaptor, `$TAU_ADAPTOR` being `fleet` in the box; what the box's
README says of them is tau's, `FLEET_BOX_CLIENT` of `@sleepymug/tau/fleet`
(docs/fleet-gateway/fleet.md).

## Design

- **Who calls.** The gateway tells each backend it carries a call to who
  calls, in `fleet-caller-bin`, as it does for any service's call
  (docs/fleet-gateway/services/index.md): a box, its id, labels, owner and
  lineage, or a client, its user, and the caps it holds of that backend:
  each upstream's transport, over the backend's tunnel, adds the header to
  every call the router makes on it. A backend decides what the caller may
  do, as any service does: a run is its submitter's, as tau has it
  (https://github.com/TauFleet/tau/blob/dev/docs/spec/protocol.md#a-runs-life),
  so a backend creates `<backend>:run/<id>` for its submitter's line, and
  answers for a run to whoever holds it.
- **tau alone is the gateway's to know.** How a backend makes its agents, and
  any other way to start a run, is an API of its own at its own path, which
  the gateway carries as any service's, knowing nothing of it, and whose
  `call` and other caps are the service's: such as dsh-taf's, which runs a
  TAF a call brings, and registers one as an agent. What is made so is then
  tau's, listed, run and followed here, a run as `<backend>/<id>`
  (https://github.com/TauFleet/tau/blob/dev/docs/spec/protocol.md#agents-and-runs-made-otherwise).
- **The router is transparent.** It holds no cap of its own but `tau:call`,
  and carries each call on as from its caller, so a run's caps are its
  backend's, the same whether a call comes through `tau` or at the
  backend's own path.
- **The backends a caller reaches** are those its names resolve to, as a
  service's name resolves (docs/fleet-gateway/services/index.md): its user's
  own, else the public one, a box's user its owner, whose `call` it holds.
  They are found again for each call, the gateway keeping nothing of runs.
  One not registered now, as while its server or the gateway restarts, is
  among them, by the caps and the spec the gateway keeps of it, and is
  **away**: a run of its is `unavailable`, not unknown, so tau's client waits
  for it, and the lists say they are missing it. A run of a backend the
  caller does not reach, one never registered, one whose `call` the caller
  does not hold, or one forgotten (docs/fleet-gateway/caps.md), is
  `not_found`, and is waited for by none.
- **The router's semantics** are tau's (one catalog by name, a name two
  backends give calling neither but by its qualified name, a run's id
  `<backend>/<id>`, what a backend sends checked, archives carried as they
  come), and its failures go to the caller as the router gives them.

## Built on

- tau's `@sleepymug/tau/router`, for the router;
  `@sleepymug/tau/rpc`, for its routes and its schema, `TAU_API` and
  `isTauBackend`; `@sleepymug/tau/fleet`, for the service's name,
  `FLEET_TAU_SERVICE`, and what a box is told of tau, `FLEET_BOX_CLIENT`;
  and tau's package, as installed beside the gateway, its client.
- The services' registrations, for the backends and their tunnels
  (docs/fleet-gateway/services/index.md); the caps, for the backends a
  caller holds the `call` of (docs/fleet-gateway/caps.md).
