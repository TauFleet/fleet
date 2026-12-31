/**
 * The gateway's refusals: each an error with its code, and its reason,
 * fleet.gateway.v1's `Failure`, as a detail, which the caller's client reads.
 * @module @sleepymug/fleet-gateway/failure
 */

import {create} from '@bufbuild/protobuf';
import {Code, ConnectError} from '@connectrpc/connect';
import {
  CheckImageResponseSchema,
  FailureSchema,
  Reason,
} from '@sleepymug/fleet-protocol/gateway';
import type {RequirementResult} from './images/compat.ts';
import {nameOf, type Principal} from './users/principal.ts';

/** A refusal, `reason` its detail, which the caller's client reads. */
export function failure(
  reason: Reason,
  code: Code,
  message: string,
): ConnectError {
  return new ConnectError(message, code, undefined, [
    {desc: FailureSchema, value: create(FailureSchema, {reason})},
  ]);
}

/** A refusal: no box is `id`. */
export function noBox(id: string): ConnectError {
  return failure(Reason.NO_BOX, Code.NotFound, `fleet: no box ${id}`);
}

/** A refusal: no volume is `volume`, an id or a name. */
export function noVolume(volume: string): ConnectError {
  return failure(Reason.NO_VOLUME, Code.NotFound, `fleet: no volume ${volume}`);
}

/** A refusal: another volume of the user's is called `name`. */
export function volumeNameTaken(name: string): ConnectError {
  return failure(
    Reason.NAME_TAKEN,
    Code.AlreadyExists,
    `fleet: there is a volume ${name} already`,
  );
}

/** A refusal: `boxes` mount volume `id`, so it is not removed. */
export function volumeInUse(
  id: string,
  boxes: readonly string[],
): ConnectError {
  return failure(
    Reason.VOLUME_IN_USE,
    Code.FailedPrecondition,
    `fleet: ${id} is mounted by ${boxes.join(', ')}: a volume is removed once no box mounts it`,
  );
}

/** A refusal: no user is `id`, or it was removed. */
export function noUser(id: string): ConnectError {
  return new ConnectError(`fleet: no user ${id}`, Code.NotFound);
}

/** A refusal: the token a server's tunnel says is removed since it came. */
export function tokenRemoved(): ConnectError {
  return new ConnectError(
    'fleet: the token the tunnel says was removed',
    Code.Unauthenticated,
  );
}

/** A refusal: `holder` holds no `cap`, as `what` needs. */
export function noCap(
  holder: Principal,
  cap: string,
  what: string,
): ConnectError {
  return new ConnectError(
    `fleet: ${what} needs ${cap}, which ${nameOf(holder)} does not hold`,
    Code.PermissionDenied,
  );
}

/** A refusal: the container of box `id` was removed by other means. */
export function boxGone(id: string): ConnectError {
  return failure(
    Reason.BOX_GONE,
    Code.FailedPrecondition,
    `fleet: the container of ${id} is gone; make another box`,
  );
}

/** A refusal: the call needs box `id` started, and it is not. */
export function notStarted(id: string): ConnectError {
  return failure(
    Reason.NOT_STARTED,
    Code.FailedPrecondition,
    `fleet: ${id} is not started`,
  );
}

/** A refusal: no service, or none the calling box has, as `message` says. */
export function noService(message: string): ConnectError {
  return failure(Reason.NO_SERVICE, Code.NotFound, `fleet: ${message}`);
}

/** A refusal: no spec with `digest` is staged. */
export function unknownSpec(digest: string): ConnectError {
  return failure(
    Reason.UNKNOWN_SPEC,
    Code.NotFound,
    `fleet: no spec ${digest} is staged; stage it`,
  );
}

/** A refusal: a spec's package, `digest`, is not uploaded. */
export function noPackage(digest: string): ConnectError {
  return failure(
    Reason.NO_PACKAGE,
    Code.FailedPrecondition,
    `fleet: the package ${digest} is not uploaded; upload it`,
  );
}

/** A refusal: another server serves the service `name` now. */
export function nameTaken(name: string): ConnectError {
  return failure(
    Reason.NAME_TAKEN,
    Code.AlreadyExists,
    `fleet: another server serves ${name} now`,
  );
}

/** A refusal: no image, admitted or listed, as `message` says. */
export function noImage(message: string): ConnectError {
  return failure(Reason.NO_IMAGE, Code.NotFound, `fleet: ${message}`);
}

/**
 * A refusal: the image `ref` fails the compatibility check, whose report is a
 * detail.
 */
export function notCompatible(
  ref: string,
  report: {id: string; requirements: RequirementResult[]},
): ConnectError {
  const unmet = report.requirements
    .filter(requirement => !requirement.met)
    .map(
      requirement =>
        `${requirement.name} needs ${requirement.needs}, found ${requirement.found}`,
    );
  return new ConnectError(
    `fleet: ${ref} is not compatible: ${unmet.join('; ')}`,
    Code.FailedPrecondition,
    undefined,
    [
      {
        desc: FailureSchema,
        value: create(FailureSchema, {reason: Reason.NOT_COMPATIBLE}),
      },
      {
        desc: CheckImageResponseSchema,
        value: create(CheckImageResponseSchema, {
          id: report.id,
          compatible: false,
          requirements: report.requirements,
        }),
      },
    ],
  );
}

/** The reason an error carries, if it carries one. */
export function reasonOf(error: unknown): Reason | undefined {
  return error instanceof ConnectError
    ? error.findDetails(FailureSchema)[0]?.reason
    : undefined;
}
