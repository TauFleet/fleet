/**
 * `@sleepymug/fleet-service-client`: what a service's client in a box runs on,
 * as the gateway makes it.
 * - {@link schema} and {@link serviceClient}: a service's methods, called
 *   through {@link serviceTransport}.
 * - {@link serviceTransport}: a Connect transport to a service, at the
 *   gateway's address: in a box, the box's own socket.
 * - {@link toMessage}, {@link toPlain} and {@link wellKnown}: plain
 *   objects, as the client's declarations have them, to and from protobuf
 *   messages; the gateway's codegen declares what they convert to.
 * @module @sleepymug/fleet-service-client
 */

export {CallError, schema, serviceClient} from './client.ts';
export {serviceTransport} from './transport.ts';
export {
  isLong,
  toMessage,
  toPlain,
  wellKnown,
  type WellKnown,
} from './plain.ts';
