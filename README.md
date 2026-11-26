# fleet

A gateway for agents' boxes: it keeps containers, each with fleet's helper
in it, the images they run, and the services that plug into it, whose
servers dial it from wherever they run, and it carries each call to where
it goes. A box's programs call its services through clients the gateway
makes from each service's schema.

| Package | What it is | Docs |
|---|---|---|
| `@sleepymug/fleet` | The gateway, `fleet serve`, its `fleet` command, its codegen, and a gateway for tests, `@sleepymug/fleet/testing` | [docs/fleet](docs/fleet/index.md) |
| `@sleepymug/fleet-sdk` | What harnesses and services' servers reach the gateway with, and `protoc-gen-fleet`, which makes the schema a server stages | [docs/fleet-sdk](docs/fleet-sdk/index.md) |
| `@sleepymug/fleet-protocol` | The contracts every end shares: the gateway's and a box's APIs, the wire, the box's layout, the gateway's address, and `net` and `pack` | [docs/fleet-protocol](docs/fleet-protocol/index.md) |
| `@sleepymug/fleet-box` | The helper, which runs in every box | [docs/fleet-box](docs/fleet-box/helper/index.md) |
| `@sleepymug/fleet-service-client` | What a box's programs call its services with | [docs/fleet-service-client](docs/fleet-service-client/index.md) |
| `@sleepymug/fleet-notes` (`services/notes`) | The example service | [docs/fleet-notes](docs/fleet-notes/index.md) |

- Installing the gateway: [docs/install.md](docs/install.md).
- Writing a service: [docs/fleet/services/writing.md](docs/fleet/services/writing.md).
- What fleet calls things: [docs/VOCAB.md](docs/VOCAB.md).

```
pnpm install
pnpm build
pnpm test
pnpm lint
```

`pnpm try:service` builds and tests the notes service out of the
repository, from the packages as packed; `pnpm test:node-floor` runs the
tests of what runs in a box on the oldest Node it runs on, in Docker.
