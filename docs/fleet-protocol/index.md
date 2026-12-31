# fleet-protocol

fleet's contracts, shared by its ends, so that no end imports another, and
a harness or a fleet server imports none of the gateway's code: the
gateway's API and a box's, as protobuf services; the paths and headers of
the gateway's HTTP/2 surface; where things lie in a box; and what every
end moves its calls and its files with, `net` and `pack`. Its schemas
are in `proto/`, its code generated from them in `src/gen/`, by `pnpm gen`
(`buf generate`, with protoc-gen-es), and kept with the sources.

## Provides

- `@sleepymug/fleet-protocol/gateway`: fleet.gateway.v1
  (`proto/fleet/gateway/v1`), the gateway's API: `Boxes`, `Volumes`,
  which boxes mount (docs/fleet-gateway/volumes.md), `Images`,
  `Services`, `Models`, the models the gateway calls and the credentials it
  calls them with (docs/fleet-gateway/models.md), `Caps`, what a holder may
  do (docs/fleet-gateway/caps.md), `Users`, the gateway's users and their
  tokens (docs/fleet-gateway/index.md#users), `Sessions`, what people sign in
  to (docs/fleet-gateway/index.md#sessions), and their messages; `Caller`, who calls a service, as the gateway tells its
  server; and `Failure`, with its `Reason`, why the gateway refused a
  call. The gateway's own service's name, `FLEET_TAU_SERVICE`, `tau`, and
  what makes a service a tau backend, `TAU_API`, `tau.v1.Agents` and
  `tau.v1.Runs`, with `isTauBackend(services)`, are tau's
  (https://github.com/TauFleet/tau/blob/dev/docs/spec/rpc.md), of `@sleepymug/tau/fleet` and `@sleepymug/tau/rpc`
  (docs/fleet-gateway/tau.md).
- `@sleepymug/fleet-protocol/box`: fleet.box.v1 (`proto/fleet/box/v1`), a
  box's API, which its helper serves, but `Box.Terminal`, which the gateway
  does: `Box`, its processes, terminals, files and trees; and `Provision`,
  which the gateway alone asks.
- `@sleepymug/fleet-protocol/wire`: the HTTP/2 surface: `routeOf(path)`,
  where a call goes, `{ kind: 'gateway' }`, `{ kind: 'service', name,
  path }`, `{ kind: 'box', box, path }` or `{ kind: 'models', path }`;
  `servicePath(name)` and `boxPath(id)`; `MODELS_PATH`, `/models`, the
  base of the models' wire, pi-messages, as a pi-messages client is given
  it, and `MESSAGES_PATH`, `/models/messages`, where a model is called;
  `MODELS_HEARTBEAT_MS`, how often, at least, a call's stream says it is
  alive, and `ModelFailure`, with `ModelFailureCode` and
  `ModelFailureReason`, why a call failed and whether its caller may try it
  again, as its `error` event says (docs/fleet-gateway/models.md); `TUNNEL_PATH`, `/fleet/tunnel`, and `TUNNEL_PROTOCOL`,
  `fleet-tunnel`, a tunnel's WebSocket subprotocol; `terminalPath(id)`, where a
  browser opens a terminal in a box, `terminalBoxOf(path)`, whose it is, and
  `TERMINAL_PROTOCOL`, `fleet-terminal`, its subprotocol; `WEB_PATH`, `/ui/`,
  where the web UI is; `HEADERS`, fleet's own, below; `HELPER_PROTOCOL`, the
  helper's tunnel's version; `SERVICE_NAME` and `BOX_ID`; `FLEET_SERVICE`,
  `fleet`, the gateway's own service of its API (docs/fleet-gateway/fleet.md); `bearer(token)`
  and `tokenOf(authorization)`, a bearer token said, and read, its scheme
  in any case; and `encodeCaller` and `decodeCaller`.
- `@sleepymug/fleet-protocol/layout`: where things lie in a box, which the
  gateway, the helper and the box's programs agree on, `boxLayout(root)`,
  `BOX_LAYOUT` the box's own:

  | Name | Value |
  |---|---|
  | `HELPER_DIR`, `HELPER_ENTRY` | `/opt/fleet`, fleet-box as it would be packed, with what it depends on, which the gateway copies into each box; `/opt/fleet/lib/helper/main.js`, which the image's Node runs |
  | `fleet`, `bin`, `services`, `modules`, `readme`, `programs` | `/fleet`, what the gateway installs; `/fleet/bin`; `/fleet/services`; `/fleet/node_modules`; `/fleet/README.md`; `/fleet/programs`, the box's programs', which the helper makes and an install keeps |
  | `TREE` | the same, relative to `/fleet`, as the gateway composes it |
  | `boxDir`, `socket`, `BOX_SOCKET`, `ADDRESS_VARIABLE` | `/run/fleet/box`, the folder of the box's own socket, which the box alone mounts, and `/run/fleet/box/fleet.sock`, `fleet.sock` in it, the gateway's, the box's programs' address of the gateway, which `$FLEET_ADDRESS` names for every process |
  | `gatewayDir`, `GATEWAY_SOCKET` | `/run/fleet/gateway`, the gateway's folder for the helpers, mounted in every box, and `gateway.sock` in it |
  | `GATEWAY_VARIABLE`, `TOKEN_VARIABLE`, `ROOT_VARIABLE` | the helper's: `FLEET_GATEWAY`, `FLEET_BOX_TOKEN`, `FLEET_BOX_ROOT` |
  | `HELPER_CHECK_VARIABLE`, `HELPER_CHECK_MARK`, `HelperCheckReport` | `FLEET_HELPER_CHECK`, given the helper in the compatibility check alone, which then prints one line, `fleet-helper-check` and its report's JSON, its uid and whether it was given the gateway's socket and the box's token, and exits |
  | `CLIENT_SCOPE`, `clientPackage(name)` | `@fleet`, and `@fleet/<name>` |
  | `DEFAULT_IMAGE`, `DEFAULT_IMAGE_NAME` | `node:26.9.0-trixie`, the gateway's own image unless `fleet-gateway --image` names another, admitted as `default` |

- `@sleepymug/fleet-protocol/net`: how fleet's ends reach one another over
  HTTP/2, listening, dialing, tunnels and calls carried
  (docs/fleet-protocol/net.md).
- `@sleepymug/fleet-protocol/pack`: trees of files as fleet moves them, tar
  archives, staged packages and digests (docs/fleet-protocol/pack.md).

## The headers

| Header | On | What it says |
|---|---|---|
| `fleet-tunnel` | a tunnel's opening | Its kind: `service` or `box`. |
| `fleet-service`, `fleet-spec` | a service's tunnel | The service's name, and the digest of the spec it serves. |
| `fleet-service-id` | a service's tunnel, optional | The service's id, `SERVICE_ID` (docs/fleet-gateway/caps.md). |
| `fleet-helper-protocol` | a box's tunnel | `HELPER_PROTOCOL`. |
| `fleet-caller-bin` | a call the gateway carries to a service | A `Caller`, binary, base64. |
| `fleet-run` | a call of a model, at `/models/messages` | The tau run it is for, `<service>/<id>`, as the gateway's service `tau` names it. |
| `fleet-reason` | a tunnel refused | A `Reason`'s name. |

## Built on

`@bufbuild/protobuf`, as a peer (docs/fleet/index.md), for the
generated code; `@connectrpc/connect` and `@connectrpc/connect-node`, as
peers, for `net`.
