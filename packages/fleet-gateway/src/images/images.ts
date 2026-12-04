/**
 * The images boxes run (docs/fleet-gateway/index.md): an image the box backend
 * lists, admitted by a name once it passes the compatibility check
 * (./compat.ts), and kept as the backend knew it then, so that a box made
 * from it runs that image whatever its name names later. `default` is the
 * gateway's own image, which it admits as a box first needs it, and again
 * once the image, or what the check asks, is not what it was admitted as.
 * @module @sleepymug/fleet-gateway/images/images
 */

import {Code, ConnectError} from '@connectrpc/connect';
import {DEFAULT_IMAGE_NAME} from '@sleepymug/fleet-protocol/layout';
import type {BoxDriver} from '../boxes/driver.ts';
import {noImage, notCompatible} from '../failure.ts';
import type {Platform} from '../platform.ts';
import {
  checkImage,
  nodeOf,
  PROBE_SCRIPT,
  REQUIREMENTS_ASKED,
  type FoundNode,
  type RequirementResult,
} from './compat.ts';
import {IMAGE_NAME, ImageRegistry, type ImageRecord} from './registry.ts';

/** The compatibility check's report of an image. */
export interface ImageReport {
  /** The image itself, as the backend knows it. */
  id: string;
  compatible: boolean;
  requirements: RequirementResult[];
  /** Its Node, if it has one. */
  node?: FoundNode;
}

/** What the images are built on. */
export interface ImagesDeps {
  /** The folder of the records. */
  dir: string;
  driver: BoxDriver;
  platform: Platform;
  /** The gateway's own image, as the backend names it. */
  defaultRef: string;
  /** fleet-box, staged, which the check runs as a box would. */
  helper: () => Promise<string>;
}

/** The images admitted, and the check that admits them. */
export class Images {
  private readonly registry: ImageRegistry;
  private defaultAdmitted: Promise<ImageRecord> | undefined;

  constructor(private readonly deps: ImagesDeps) {
    this.registry = new ImageRegistry(deps.dir);
  }

  /** Check an image the backend lists, by the name it lists it by. */
  async check(ref: string): Promise<ImageReport> {
    if (ref === '') {
      throw new ConnectError(
        'fleet: check takes an image',
        Code.InvalidArgument,
      );
    }
    const image = await this.deps.driver.inspectImage(ref);
    if (image === undefined) {
      throw noImage(`the box backend lists no image ${ref}; pull it first`);
    }
    const [platform, probe] = await Promise.all([
      this.deps.driver.platform(),
      this.deps.driver.runInImage(image.id, PROBE_SCRIPT),
    ]);
    const node = nodeOf(probe);
    const helper =
      node === undefined
        ? undefined
        : await this.deps.driver.checkHelper({
            image: image.id,
            node: node.path,
            helper: await this.deps.helper(),
          });
    const requirements = checkImage({
      platform,
      image,
      probe,
      ...(helper === undefined ? {} : {helper}),
      helperUid: this.deps.driver.helperUid,
    });
    return {
      id: image.id,
      compatible: requirements.every(requirement => requirement.met),
      requirements,
      ...(node === undefined ? {} : {node}),
    };
  }

  /**
   * Admit an image the backend lists by `name`, in place of what had the name.
   */
  async admit(
    name: string,
    ref: string,
    description: string,
  ): Promise<ImageRecord> {
    if (name === DEFAULT_IMAGE_NAME) {
      throw new ConnectError(
        `fleet: ${DEFAULT_IMAGE_NAME} is the gateway's own image, which \`fleet-gateway --image\` names`,
        Code.InvalidArgument,
      );
    }
    if (!IMAGE_NAME.test(name)) {
      throw new ConnectError(
        `fleet: an image's name is lowercase letters, digits and hyphens, a letter first, not ${JSON.stringify(name)}`,
        Code.InvalidArgument,
      );
    }
    return await this.admitting(name, ref, ref, description);
  }

  /** The images admitted, `default` first, then by name. */
  async list(): Promise<ImageRecord[]> {
    return (await this.registry.list()).sort((a, b) =>
      a.name === DEFAULT_IMAGE_NAME
        ? -1
        : b.name === DEFAULT_IMAGE_NAME
          ? 1
          : a.name < b.name
            ? -1
            : a.name > b.name
              ? 1
              : 0,
    );
  }

  /** Forget an image's name. */
  async remove(name: string): Promise<void> {
    if (name === DEFAULT_IMAGE_NAME) {
      throw new ConnectError(
        `fleet: ${DEFAULT_IMAGE_NAME} is the gateway's own image, which stays`,
        Code.InvalidArgument,
      );
    }
    if (
      !IMAGE_NAME.test(name) ||
      (await this.registry.get(name)) === undefined
    ) {
      throw noImage(`no image ${name} is admitted`);
    }
    await this.registry.delete(name);
    this.deps.platform.log(`forgot the image ${name}`);
  }

  /**
   * The image a box is made from, by its name, `default` for none: one admitted
   * against other requirements than the check's now is checked again, as it
   * was admitted.
   */
  async resolve(name: string): Promise<ImageRecord> {
    if (name === '' || name === DEFAULT_IMAGE_NAME) return this.defaultImage();
    const record = IMAGE_NAME.test(name)
      ? await this.registry.get(name)
      : undefined;
    if (record === undefined) throw noImage(`no image ${name} is admitted`);
    if (record.asked === REQUIREMENTS_ASKED) return record;
    return await this.admitting(
      record.name,
      record.ref,
      record.id,
      record.description,
    );
  }

  /**
   * `default`, the gateway's own image, admitted if it is not, or not as the
   * image and the check are now.
   */
  defaultImage(): Promise<ImageRecord> {
    this.defaultAdmitted ??= (async () => {
      const {defaultRef} = this.deps;
      const kept = await this.registry.get(DEFAULT_IMAGE_NAME);
      const image = await this.deps.driver.inspectImage(defaultRef);
      if (
        kept !== undefined &&
        kept.ref === defaultRef &&
        kept.asked === REQUIREMENTS_ASKED &&
        image?.id === kept.id
      ) {
        return kept;
      }
      return await this.admitting(
        DEFAULT_IMAGE_NAME,
        defaultRef,
        defaultRef,
        '',
      );
    })().catch((error: unknown) => {
      this.defaultAdmitted = undefined;
      throw error;
    });
    return this.defaultAdmitted;
  }

  /**
   * Check the image `image` names, a ref or an id, and admit it as `ref` by
   * `name`.
   */
  private async admitting(
    name: string,
    ref: string,
    image: string,
    description: string,
  ): Promise<ImageRecord> {
    const report = await this.check(image);
    if (!report.compatible || report.node === undefined) {
      throw notCompatible(ref, report);
    }
    const record: ImageRecord = {
      name,
      ref,
      id: report.id,
      node: report.node.path,
      nodeVersion: report.node.version,
      description,
      admittedAt: this.deps.platform.now().toISOString(),
      asked: REQUIREMENTS_ASKED,
    };
    await this.registry.put(record);
    this.deps.platform.log(
      `admitted ${ref} as the image ${name}, Node ${record.nodeVersion} at ${record.node}`,
    );
    return record;
  }
}
