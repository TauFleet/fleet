# fleet/arun

The gateway's own service, `arun` (docs/fleet-gateway/index.md), which calls
agents: those of the **arun backends** the caller reaches, the services that
serve arun's API, `arun.v1.Agents` and `arun.v1.Runs`
(https://github.com/TauFleet/arun/blob/dev/docs/spec/rpc.md), each run carried
to the backend its agent is of. arun's router does it
(https://github.com/TauFleet/arun/blob/dev/docs/spec/router.md), in front of
the caller's arun backends, each its upstream by its service's name. Of
agents, the gateway knows arun's API, through its package, and runs none
itself.

## Provides

The service `arun`, at `/services/arun/` on the clients' socket and each
box's own, served by the gateway, which no server may serve, a public
service of the gateway's own: arun's `Agents` and `Runs`, as arun's spec
says, each request checked as arun's routes check one from a client they do
not trust, and served by arun's router.

| Method | What the gateway does |
|---|---|
| `Agents.List` | Lists the agents of every arun backend the caller reaches, by name. |
| `Agents.Describe` | Describes the agent of the name, asking each backend. |
| `Runs.Submit` | Starts a run of the agent of the name on its backend, its id `<backend>/<id>`. |
| `Runs.Status`, `Result`, `Trace`, `Release` | Carries the call to the backend the run's id names. |
| `Runs.List` | Lists the runs of every arun backend the caller reaches. |

A service is an arun backend when its spec says it serves both
`arun.v1.Agents` and `arun.v1.Runs` (docs/fleet-gateway/services/index.md):
its schema and routes arun's, `descriptors()` and `routes(backendOf)` of
`@sleepymug/arun/rpc`. It is a service as any other besides: its calls reach
it at its own path too, from the boxes made with it.

A box made with `arun` has the client the gateway makes from its schema, as
of any service (docs/fleet-gateway/codegen.md), `@fleet/arun`, its `agents`
and `runs`; the service has no package.

## Design

- **Who calls.** The gateway tells each backend it carries a call to who
  calls, in `fleet-caller-bin`, as it does for any service's call
  (docs/fleet-gateway/services/index.md): a box made with `arun`, its id,
  labels and owner, or a client, its user: each upstream's transport, over
  the backend's tunnel, adds the header to every call the router makes on
  it. A backend decides what the caller may do, as any service does.
- **The backends a caller reaches** are those its names resolve to, as a
  service's name resolves (docs/fleet-gateway/services/index.md): its user's
  own, else the public one; a box's user is its owner. They are found again
  for each call: the gateway keeps nothing of them, nor of runs.
- **The router's semantics** are arun's (one catalog by name, a name two
  backends give calling neither, a run's id `<backend>/<id>`, what a backend
  sends checked, archives carried as they come), and its failures go to the
  caller as the router gives them.

## Built on

- arun's `@sleepymug/arun/router`, for the router, and
  `@sleepymug/arun/rpc`, for its routes and its schema.
- The services' registrations, for the backends and their tunnels
  (docs/fleet-gateway/services/index.md).
