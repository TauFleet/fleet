/**
 * The fleet SDK as the client of the gateway's own service `fleet`, in a box
 * made with it (docs/fleet-gateway/fleet.md): what its commands do, and how a
 * program uses it, for the box's README, which the gateway writes.
 * @module @sleepymug/fleet/box-client
 */

/** What a box's README says of the fleet SDK, its commands and its use. */
export interface BoxClient {
  /** What each of the package's commands does, in a sentence, by its name. */
  readonly commands: Readonly<Record<string, string>>;
  /** How a box's programs use the package. */
  readonly client: string;
}

/** The fleet SDK, in a box made with the gateway's own service `fleet`. */
export const BOX_CLIENT: BoxClient = {
  commands: {
    fleet:
      "Drives the gateway as this box: `fleet box create --service <name> [--grant <capability>]…` makes a box of this box's, stopped, and prints its id, " +
      '`fleet box exec <box> -- <program> …` and `fleet box sh <box>` run in one, started first, `fleet box list` lists those ' +
      'this box holds, those it made, and theirs, `fleet box rm <box>` removes one, with those it made; `fleet service list` and `fleet image list` ' +
      'say what a box can be made with; `fleet models` lists the models this box can call; `fleet --help` says the rest.',
    'protoc-gen-fleet':
      "buf's plugin that makes a service's schema for the SDK's `serve`, which a client of the gateway serves, never a box.",
  },
  client:
    "`Fleet.connect()` reaches the gateway as this box, at `$FLEET_ADDRESS`, this box's own socket: " +
    "`const fleet = await Fleet.connect(); const box = await fleet.create({ services: ['<name>'] }); await box.start(); " +
    "console.log(await box.output(['ls', '/fleet']))` makes a box of this box's and runs a program in it; " +
    '`fleet.models.endpoint` is where a pi-ai pi-messages client calls a model, its id `<provider>/<model>`, as ' +
    "`fleet models` lists them, with the credentials of this box's owner, which never enter the box. This box holds " +
    "the boxes it made, and theirs, and removing one removes those it made; `create({ grants: ['<capability>'] })` grants " +
    'the box made those of the capabilities this box holds, in place of what its services bring.',
};
