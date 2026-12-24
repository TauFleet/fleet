/**
 * @module @sleepymug/fleet-gateway/util/writable
 */

/** `T`, while it is put together, a property at a time. */
export type Writable<T> = {-readonly [K in keyof T]: T[K]};
