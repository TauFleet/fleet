/**
 * `@sleepymug/fleet-gateway/gateway`: the gateway, for a process of one's own
 * choosing, as `fleet-gateway` (./main.ts) and a test run one.
 * - {@link FleetGateway}, put together from its home, its driver and its
 *   platform, and {@link serve}, which serves it on its sockets.
 * - {@link DockerDriver} and {@link LocalDriver}, where its boxes are.
 * - {@link Authenticator}, which finds the user a token is of;
 *   {@link FileUsers}, the users of a file and their tokens; and
 *   {@link MemoryUsers}, those in memory, as for a test.
 * @module @sleepymug/fleet-gateway/gateway
 */

export {FleetGateway, type BoxListener, type GatewayDeps} from './gateway.ts';
export {
  serve,
  type ServeOptions,
  type Serving,
  type Sockets,
  type TcpOptions,
} from './http/server.ts';
export type {Authenticator} from './auth/authenticator.ts';
export {FileUsers, type UserEntry} from './auth/file.ts';
export {MemoryUsers} from './auth/memory.ts';
export type {User} from './auth/principal.ts';
export {EVERY_USER, KINDS, OPERATOR} from './caps/caps.ts';
export {fleetHome, fleetPaths, type FleetPaths} from './home.ts';
export {systemPlatform, type Platform} from './platform.ts';
export type {BoxDriver, ContainerSpec, ContainerState} from './boxes/driver.ts';
export {DockerDriver, BOX_LABEL} from './boxes/docker.ts';
export {LocalDriver} from './boxes/local.ts';
