/**
 * `@sleepymug/fleet`: the gateway's client (./fleet.ts), its boxes
 * (./box.ts), a service served to it (./serve.ts), who calls a service
 * (./caller.ts), and the gateway's failures (./errors.ts).
 * @module @sleepymug/fleet
 */

export {Fleet, type ConnectOptions} from './fleet.ts';
export {BoxState, FleetBox, type BoxListener, type ExecOptions} from './box.ts';
export type {
  Registration,
  ServiceDefinition,
  ServiceKindName,
} from './serve.ts';
export {boxOf, callerOf, userOf} from './caller.ts';
export {FleetUnreachable, Reason, reasonOf, reportOf} from './errors.ts';
export type {
  Box,
  Caller,
  CheckImageResponse,
  Image,
  Requirement,
  Service,
} from '@sleepymug/fleet-protocol/gateway';
