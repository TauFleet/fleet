# fleet

A gateway for agents' boxes: it keeps containers, each with fleet's helper
in it, the images they run, and the services that plug into it, whose
servers dial it from wherever they run, and it carries each call to where
it goes. A box's programs call its services through clients the gateway
makes from each service's schema. It calls agents too, through its own
service, `tau`: those of the services that serve tau's API
([docs/fleet-gateway/tau.md](docs/fleet-gateway/tau.md)); and models, for
its users, with pi-ai, which it runs, and the credentials it keeps, each
user's own and the public ones, over pi-ai's own wire, pi-messages
([docs/fleet-gateway/models.md](docs/fleet-gateway/models.md)). What each
call may do is what its caller holds, its caps, each a service's, which a
box is granted as it is made
([docs/fleet-gateway/caps.md](docs/fleet-gateway/caps.md)).

| Package | What it is | Docs |
|---|---|---|
| `@sleepymug/fleet` | The fleet SDK: what harnesses and services' servers reach the gateway with; the `fleet` command, its clients'; and `protoc-gen-fleet`, which makes the schema a server stages | [docs/fleet](docs/fleet/index.md) |
| `@sleepymug/fleet-gateway` | The gateway, run by `fleet-gateway`, its codegen, its service `tau`, its models, and a gateway for tests, `@sleepymug/fleet-gateway/testing` | [docs/fleet-gateway](docs/fleet-gateway/index.md) |
| `@sleepymug/fleet-web` | The web UI, which manages what the gateway keeps, and which the gateway serves on its TCP port | [docs/fleet-web](docs/fleet-web/index.md) |
| `@sleepymug/fleet-protocol` | The contracts every end shares: the gateway's and a box's APIs, the wire, the box's layout, and `net` and `pack` | [docs/fleet-protocol](docs/fleet-protocol/index.md) |
| `@sleepymug/fleet-box` | The helper, which runs in every box | [docs/fleet-box](docs/fleet-box/helper/index.md) |
| `@sleepymug/fleet-service-client` | What a box's programs call its services with, and where a client reaches the gateway, its address and token | [docs/fleet-service-client](docs/fleet-service-client/index.md) |

- Writing a service: [docs/fleet-gateway/services/writing.md](docs/fleet-gateway/services/writing.md), which walks through
  the example service, fleet-notes, in a repository of its own: [TauFleet/notes](https://github.com/TauFleet/notes).
- What fleet calls things: [docs/VOCAB.md](docs/VOCAB.md).

## Deploying

On linux, with Docker:

```
npm install --global @sleepymug/fleet-gateway @sleepymug/fleet
docker pull node:26.9.0-trixie
fleet-gateway init        # its admin, and this machine's client config
fleet-gateway             # until interrupted
```

Images, the config file, models, users, clients on other machines and running
it as a service: [docs/deploy.md](docs/deploy.md).

## Developing

```
pnpm install
pnpm build
pnpm test
pnpm lint
```

`pnpm test:web` runs the web UI's tests in a browser, which
`pnpm exec playwright install chromium-headless-shell` brings.

`pnpm test:node-floor` runs the
tests of what runs in a box on the oldest Node it runs on, in Docker.

`pnpm perf [<case> …]` runs the performance tests, each a case in
scripts/perf/, against a gateway of their own, this checkout's unless
`--target installed` says the `fleet-gateway` and `fleet` commands on the
PATH, or `--target <dir>` another checkout or a project that installs them, in a home made for the run,
its boxes Docker's unless `--driver local`, and prints what each step took,
its rate and the peak memory of the gateway and its client; `--json <file>`
writes them, to compare runs; `--profile <dir>` writes CPU profiles of the
client, the gateway and the boxes' helpers, with `--driver local`, and says
what took each one's time; `--box-env <k>=<v>` sets a variable of each box's; `--image <image>` makes
the boxes from an image, admitted as the compatibility check passes it;
and `--help` says the cases and their options.
