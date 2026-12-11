# fleet/agents

The gateway's own service, `tau` (docs/fleet-gateway/index.md), which calls
agents: those of the services registered as **arun backends**, which serve
arun's API, `arun.v1.Agents` and `arun.v1.Runs`
(https://github.com/TauFleet/arun/blob/dev/docs/spec/rpc.md), and the
**TAUs** registered with the gateway, which it keeps; each run carried to
the backend its agent is of, a TAU's to the **TAU runner**, an arun backend
that serves `tau.v1.Taus` too
(https://github.com/TauFleet/tau/blob/dev/docs/spec/rpc.md). tau's fleet
adaptor calls it, as the `tau` command and SDK do with `--adaptor fleet`,
in a box made with it or as a client of the gateway. Of agents, the gateway
knows arun's API and tau's format, through their packages, and runs
none itself.

## Provides

The service `tau`, at `/services/tau/` on the clients' socket and each
box's own, served by the gateway, which no server may serve, a public
service of the gateway's own: arun's `Agents` and `Runs`, and tau's `Taus`
and `Registry`, each as tau's spec says, each request checked as tau's
routes check one from a client they do not trust.

| Method | What the gateway does |
|---|---|
| `Agents.List` | Lists the agents of every arun backend the caller reaches, and every TAU registered here, by name. |
| `Agents.Describe` | Describes the agent of the name, asking each backend. |
| `Runs.Submit` | Starts a run of the agent of the name on its backend; a TAU registered here, with the TAU, on the TAU runner. |
| `Runs.Status`, `Result`, `Trace`, `Release` | Carries the call to the backend the run's id names. |
| `Runs.List` | Lists the runs of every arun backend the caller reaches. |
| `Taus.Submit` | Starts a run of the TAU the call brings, on the TAU runner. |
| `Registry.Register`, `Unregister` | Keeps a TAU as an agent, by its name, or drops it. |

A service is an arun backend, or a TAU runner, as its server says, its
definition's `kind` for the fleet SDK's `serve`: `arun-backend`, which
serves `arun.v1.Agents` and `arun.v1.Runs`, or `tau-runner`, which serves
`tau.v1.Taus` too, which staging checks; `plain`, by default, is neither
(docs/fleet-gateway/services/index.md). It is a service as any other
besides: its calls reach it at its own path too, from the boxes made with
it.

A box made with `tau` has tau's package, `@sleepymug/tau`, as installed
beside the gateway, as its client, its `tau` command on the PATH, and
`TAU_ADAPTOR=fleet`, so both call agents through the service; its README
points to tau's TAU.md, at `/fleet/services/tau/TAU.md`, for what an agent
takes and a run promises.

## Design

- **Who calls.** The gateway tells each backend it carries a call to who
  calls, in `fleet-caller-bin`, as it does for any service's call
  (docs/fleet-gateway/services/index.md): a box made with `tau`, its id,
  labels and owner, or a client, its user. A backend decides what the
  caller may do, as any service does.
- **The backends a caller reaches** are those its names resolve to, as a
  service's name resolves (docs/fleet-gateway/services/index.md): its user's
  own, else the public one; a box's user is its owner. They are found again
  for each call: the gateway keeps nothing of them.
- **One list of agents, by name.** A name that more than one source gives,
  two backends, or a backend and a TAU registered here, calls none of them:
  the list leaves it out, and describing or running it is refused,
  `failed_precondition`, saying whose agents it names.
- **A run's id** is its backend's name and the backend's own id of it,
  `<backend>/<id>`, so that each call on the run goes to the backend that
  runs it, as the name resolves for the caller, and the gateway keeps
  nothing of runs; a run of a TAU is the TAU runner's.
- **The TAUs registered here** are the gateway's, any user's to register,
  run and drop, each kept as its directory, `taus/<name>/` in the gateway's
  home, read from its archive as tau reads one, checked as it comes, and a
  TAU that breaks tau's spec refused, `invalid_argument`. One registered
  by a name replaces the one kept by it, whole; a name an arun backend the
  caller reaches has an agent by is refused, `already_exists`.
- **One TAU runner at a time**, of each user's, and one public: a second
  server of a runner by another name is refused, `NAME_TAKEN`. A caller's
  is its user's own, else the public one; without one, a run of a TAU is
  refused, `failed_precondition`.
- **Carried as it comes.** A call's archive, a result's, and a TAU's go on
  in chunks as they arrive; a description, a status and a trace are checked
  as arun's protocol has them, a backend that breaks it failing the call,
  `internal`, saying so.

## Built on

- arun's `@sleepymug/arun` and `@sleepymug/arun/rpc`, for its services'
  clients and what they check, and tau's `@sleepymug/tau/rpc`, for its
  routes, and `@sleepymug/tau/format`, for the TAUs it keeps.
- The services' registrations, for the backends and their tunnels
  (docs/fleet-gateway/services/index.md).
