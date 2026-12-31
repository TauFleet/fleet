/**
 * The gateway's API, fleet.gateway.v1 (proto/fleet/gateway/v1): `Boxes`,
 * `Volumes`, `Images`, `Services`, `Models`, `Caps`, `Users` and `Sessions`,
 * which its clients call, harnesses, services' servers and the web UI;
 * `Caller`, which the gateway tells a service each call comes from;
 * `Failure`, why it refused a call.
 * @module @sleepymug/fleet-protocol/gateway
 */

export * from './gen/fleet/gateway/v1/boxes_pb.ts';
export * from './gen/fleet/gateway/v1/caller_pb.ts';
export * from './gen/fleet/gateway/v1/caps_pb.ts';
export * from './gen/fleet/gateway/v1/failure_pb.ts';
export * from './gen/fleet/gateway/v1/images_pb.ts';
export * from './gen/fleet/gateway/v1/models_pb.ts';
export * from './gen/fleet/gateway/v1/services_pb.ts';
export * from './gen/fleet/gateway/v1/sessions_pb.ts';
export * from './gen/fleet/gateway/v1/users_pb.ts';
export * from './gen/fleet/gateway/v1/volumes_pb.ts';
