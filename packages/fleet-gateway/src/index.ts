/**
 * `@sleepymug/fleet-gateway/gateway`: the gateway, for a process of one's own
 * choosing, as `fleet-gateway` (./main.ts) and a test run one.
 * - {@link FleetGateway}, put together from its home, its driver and its
 *   platform, and {@link serve}, which serves it on its sockets.
 * - {@link DockerDriver} and {@link LocalDriver}, where its boxes are.
 * - {@link makeAdmin}, which makes a token of the gateway's admin, and the
 *   admin if there is none, while no gateway runs in the home.
 * @module @sleepymug/fleet-gateway/gateway
 */

export {FleetGateway, type GatewayDeps} from './gateway.ts';
export {
  serve,
  type ServeOptions,
  type Serving,
  type Sockets,
  type TcpOptions,
} from './http/server.ts';
export {type AdminMade, makeAdmin} from './init.ts';
export {fleetHome, fleetPaths, type FleetPaths} from './home.ts';
export {systemPlatform, type Platform} from './platform.ts';
export type {BoxDriver, ContainerSpec, ContainerState} from './boxes/driver.ts';
export {DockerDriver, BOX_LABEL} from './boxes/docker.ts';
export {LocalDriver} from './boxes/local.ts';
export type {VolumeDriver, VolumeMount, VolumeSpec} from './volumes/driver.ts';
