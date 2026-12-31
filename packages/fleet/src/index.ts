/**
 * `@sleepymug/fleet`: the gateway's client (./fleet.ts), its boxes
 * (./box.ts), its models (./models.ts), a service served to it
 * (./serve.ts), who calls a service, and the caps it holds of it
 * (./caller.ts), the gateway's
 * failures (./errors.ts), and what a box's README says of the SDK in a box
 * holding the gateway's own `fleet:call` (./box-client.ts).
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
export {
  DEFAULT_CALL,
  type CapClassDefinition,
  type Registration,
  type ServiceDefinition,
} from './serve.ts';
export {boxOf, callerOf, holderOf, holds, needCap, userOf} from './caller.ts';
export {FleetUnreachable, Reason, reasonOf, reportOf} from './errors.ts';
export {BOX_CLIENT, type BoxClient} from './box-client.ts';
export type {
  Box,
  Caller,
  HeldCap,
  Holder,
  CheckImageResponse,
  Image,
  Mount,
  Requirement,
  Service,
  Token,
  User,
  Volume,
} from '@sleepymug/fleet-protocol/gateway';
