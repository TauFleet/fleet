/**
 * The gateway's API, fleet.gateway.v1 (proto/fleet/gateway/v1): `Boxes`,
 * `Images`, `Services` and `Models`, which its clients call, harnesses and
 * services' servers;
 * `Caller`, which the gateway tells a service each call comes from;
 * `Failure`, why it refused a call; and the gateway's own service, `tau`,
 * and what makes a service a tau backend.
 * @module @sleepymug/fleet-protocol/gateway
 */

export * from './gen/fleet/gateway/v1/boxes_pb.ts';
export * from './gen/fleet/gateway/v1/caller_pb.ts';
export * from './gen/fleet/gateway/v1/failure_pb.ts';
export * from './gen/fleet/gateway/v1/images_pb.ts';
export * from './gen/fleet/gateway/v1/models_pb.ts';
export * from './gen/fleet/gateway/v1/services_pb.ts';

/** The gateway's own service, tau's API, at `/services/tau/`. */
export const TAU_SERVICE = 'tau';

/**
 * The protobuf services of tau's API, `tau.v1.Agents` and `tau.v1.Runs`,
 * by their full names, which a tau backend serves.
 */
export const TAU_API: readonly string[] = ['tau.v1.Agents', 'tau.v1.Runs'];

/**
 * Whether a service is a tau backend: whether the protobuf services it
 * serves, by their full names, include tau's API.
 */
export function isTauBackend(services: readonly string[]): boolean {
  return TAU_API.every(name => services.includes(name));
}
