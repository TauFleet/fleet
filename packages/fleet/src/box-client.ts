/**
 * The fleet SDK as the client of the gateway's own service `fleet`, in a box
 * holding `fleet:call` (docs/fleet-gateway/fleet.md): what its commands do,
 * and how a program uses it, for the box's README, which the gateway writes.
 * @module @sleepymug/fleet/box-client
 */

/** What a box's README says of the fleet SDK, its commands and its use. */
export interface BoxClient {
  /** What each of the package's commands does, in a sentence, by its name. */
  readonly commands: Readonly<Record<string, string>>;
  /** How a box's programs use the package. */
  readonly client: string;
}

/** The fleet SDK, in a box holding the gateway's own `fleet:call`. */
export const BOX_CLIENT: BoxClient = {
  commands: {
    fleet:
      "Drives the gateway as this box, of its owner's: `fleet box create` makes a box for this box, stopped, holding the caps " +
      'it holds that a box made for a box is granted, `--grant <cap>` and `--revoke <cap>` more and less, and prints its id; ' +
      '`fleet box exec <box> -- <program> …` and `fleet box sh <box>` run in one, started first, `fleet box list` lists ' +
      'the boxes this box manages, `fleet box rm <box>` removes one, with those it made; `fleet volume create` makes a ' +
      'volume, a folder that boxes share and that outlives them, which a box mounts as it is made, ' +
      '`fleet box create --mount <volume>:<path>`, `:ro` after to read alone; `fleet caps` lists the caps this box ' +
      'holds, `fleet caps grant <box> <cap>` and `revoke` change those of a box it manages; `fleet service list` and ' +
      '`fleet image list` say what a box can be made with; `fleet models` lists the models this box can call; ' +
      '`fleet --help` says the rest.',
    'protoc-gen-fleet':
      "buf's plugin that makes a service's schema for the SDK's `serve`, which a client of the gateway serves, never a box.",
  },
  client:
    "`Fleet.connect()` reaches the gateway as this box, of its owner's, at `$FLEET_ADDRESS`, this box's own socket: " +
    "`const fleet = await Fleet.connect(); const box = await fleet.create({ grant: ['<service>:call'] }); await box.start(); " +
    "console.log(await box.output(['ls', '/fleet']))` makes a box for this box, with a service's client, and runs a program " +
    'in it; `fleet.caps.list({})` lists the caps this box holds; `fleet.models.endpoint` is where a pi-ai pi-messages ' +
    'client calls a model, its id `<provider>/<model>`, as `fleet models` lists them, with the credentials of this ' +
    "box's owner, which never enter the box. This box manages the boxes made for it, and removing one removes those it made.",
};
