/**
 * `@sleepymug/fleet`: the gateway's client (./fleet.ts), its boxes
 * (./box.ts), its models (./models.ts), a service served to it
 * (./serve.ts), who calls a service (./caller.ts), the gateway's
 * failures (./errors.ts), and what a box's README says of the SDK in a box
 * made with the gateway's own service `fleet` (./box-client.ts).
 * @module @sleepymug/fleet
 */

export {Fleet, type ConnectOptions} from './fleet.ts';
export {
  FleetModels,
  type AuthEvent,
  type AuthInteraction,
  type AuthPrompt,
  type AuthType,
  type ModelInfo,
  type ModelsEndpoint,
  type ProviderInfo,
  type StoredCredential,
} from './models.ts';
export {BoxState, FleetBox, type BoxListener, type ExecOptions} from './box.ts';
export type {Registration, ServiceDefinition} from './serve.ts';
export {boxOf, callerOf, userOf} from './caller.ts';
export {FleetUnreachable, Reason, reasonOf, reportOf} from './errors.ts';
export {BOX_CLIENT, type BoxClient} from './box-client.ts';
export type {
  Box,
  Caller,
  CheckImageResponse,
  Image,
  Requirement,
  Service,
} from '@sleepymug/fleet-protocol/gateway';
