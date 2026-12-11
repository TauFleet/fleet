# fleet

A gateway for agents' boxes: it keeps containers, each with fleet's helper
in it, the images they run, and the services that plug into it, whose
servers dial it from wherever they run, and it carries each call to where
it goes. A box's programs call its services through clients the gateway
makes from each service's schema. It calls agents too, through its own
service, `tau`: those of the services that serve arun's API, and the TAUs
registered with it ([docs/fleet-gateway/agents.md](docs/fleet-gateway/agents.md)).

| Package | What it is | Docs |
|---|---|---|
| `@sleepymug/fleet` | The fleet SDK: what harnesses and services' servers reach the gateway with; the `fleet` command, its clients'; and `protoc-gen-fleet`, which makes the schema a server stages | [docs/fleet](docs/fleet/index.md) |
| `@sleepymug/fleet-gateway` | The gateway, run by `fleet-gateway`, its codegen, its service `tau`, and a gateway for tests, `@sleepymug/fleet-gateway/testing` | [docs/fleet-gateway](docs/fleet-gateway/index.md) |
| `@sleepymug/fleet-protocol` | The contracts every end shares: the gateway's and a box's APIs, the wire, the box's layout, and `net` and `pack` | [docs/fleet-protocol](docs/fleet-protocol/index.md) |
| `@sleepymug/fleet-box` | The helper, which runs in every box | [docs/fleet-box](docs/fleet-box/helper/index.md) |
| `@sleepymug/fleet-service-client` | What a box's programs call its services with, and where a client reaches the gateway, its address and token | [docs/fleet-service-client](docs/fleet-service-client/index.md) |

- Installing the gateway: [docs/install.md](docs/install.md).
- Writing a service: [docs/fleet-gateway/services/writing.md](docs/fleet-gateway/services/writing.md), which walks through
  the example service, fleet-notes, in a repository of its own: [TauFleet/notes](https://github.com/TauFleet/notes).
- What fleet calls things: [docs/VOCAB.md](docs/VOCAB.md).

```
pnpm install
pnpm build
pnpm test
pnpm lint
```

`pnpm test:node-floor` runs the
tests of what runs in a box on the oldest Node it runs on, in Docker.
