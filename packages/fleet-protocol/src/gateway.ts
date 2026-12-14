/**
 * The gateway's API, fleet.gateway.v1 (proto/fleet/gateway/v1): `Boxes`,
 * `Images`, `Services` and `Models`, which its clients call, harnesses and
 * services' servers;
 * `Caller`, which the gateway tells a service each call comes from;
 * `Failure`, why it refused a call; and the gateway's own service, `arun`,
 * and what makes a service an arun backend.
 * @module @sleepymug/fleet-protocol/gateway
 */

export * from './gen/fleet/gateway/v1/boxes_pb.ts';
export * from './gen/fleet/gateway/v1/caller_pb.ts';
export * from './gen/fleet/gateway/v1/failure_pb.ts';
export * from './gen/fleet/gateway/v1/images_pb.ts';
export * from './gen/fleet/gateway/v1/models_pb.ts';
export * from './gen/fleet/gateway/v1/services_pb.ts';

/** The gateway's own service, arun's API, at `/services/arun/`. */
export const ARUN_SERVICE = 'arun';

/**
 * The protobuf services of arun's API, `arun.v1.Agents` and `arun.v1.Runs`,
 * by their full names, which an arun backend serves.
 */
export const ARUN_API: readonly string[] = ['arun.v1.Agents', 'arun.v1.Runs'];

/**
 * Whether a service is an arun backend: whether the protobuf services it
 * serves, by their full names, include arun's API.
 */
export function isArunBackend(services: readonly string[]): boolean {
  return ARUN_API.every(name => services.includes(name));
}
