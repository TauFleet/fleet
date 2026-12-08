# Installing fleet

The gateway, `fleet-gateway`, which keeps the boxes, Docker containers each
with fleet's helper, which it copies in from what is installed, the images
they run, and the services that plug into them (docs/fleet-gateway/index.md);
and its clients' command, `fleet`.

On linux, with Docker on the PATH:

1. The gateway, and its clients' command, `fleet`; and, if wanted, the
   example service, fleet-notes, whose client, `@fleet/notes`, every box
   made with it then has (https://github.com/TauFleet/notes):

   ```
   npm install --global @sleepymug/fleet-gateway @sleepymug/fleet @sleepymug/fleet-notes
   ```

   A client elsewhere on the host needs `@sleepymug/fleet` alone.

   With pnpm, `pnpm approve-builds --global` for node-pty, which the gateway
   runs a local box's terminals with.

2. The gateway's own image, which boxes run unless made with another,
   `node:26.9.0-trixie` unless `fleet-gateway --image` names another, which
   Docker must have, since the gateway pulls none:

   ```
   docker pull node:26.9.0-trixie
   ```

   Any image with `/bin/sh`, and `kill`, `bash` and Node 22.18 or later on
   its PATH, for Docker's platform, whose entrypoint, if it has one, runs
   what it is given as root, as `docker-entrypoint.sh` of Node's images
   does, may be admitted beside it, by a name a box is made with
   (docs/fleet/cli/index.md), once the gateway runs:

   ```
   fleet image check <image>
   fleet image admit <name> <image> --description '<what it has>'
   ```

   The description is what the README of each box made from the image
   tells the box's agent it has, such as `git, curl and python3`.

3. Its first admin, once, as the user that runs it: `fleet-gateway init`
   makes this machine's user's name an admin, or the user it names, and
   writes the client config, `~/.config/fleet/config.yaml`, with the
   gateway's socket and a token of the admin's, since every call says a
   user's token (docs/fleet-gateway/index.md#users):

   ```
   fleet-gateway init
   ```

4. The gateway, in a terminal, or as a systemd user unit, its home
   `~/.fleet` unless `$FLEET_HOME` names another
   (docs/fleet-gateway/index.md#the-command);
   and, beside it, each service, such as fleet-notes:

   ```
   fleet-gateway
   fleet-notes
   ```

   Its clients on this machine reach it as the client config says
   (docs/fleet/index.md).

5. If wanted, its clients elsewhere: a TCP port, served beside the
   socket, over TLS, with a certificate and its key, and a user for each,
   with a token, which the user's client says, `$FLEET_TOKEN`
   (docs/fleet-gateway/index.md#users):

   ```
   fleet-gateway user add alice --role user
   fleet-gateway token create alice laptop          # printed once
   fleet-gateway --listen https://0.0.0.0:7443 --tls-cert cert.pem --tls-key key.pem
   ```

   or, the same, in its config file, `~/.config/fleet-gateway/config.yaml`,
   so that `fleet-gateway` alone serves it so
   (docs/fleet-gateway/index.md#the-command):

   ```yaml
   listen: https://0.0.0.0:7443
   tls: {cert: /etc/fleet/cert.pem, key: /etc/fleet/key.pem}
   ```

   and, where alice is, `@sleepymug/fleet` alone, the gateway's address
   and her token in her client's config file, `~/.config/fleet/config.yaml`,
   hers alone, or in `$FLEET_ADDRESS` and `$FLEET_TOKEN`:

   ```
   printf 'address: https://fleet.example:7443\ntoken: fleet_…\n' > ~/.config/fleet/config.yaml
   chmod 600 ~/.config/fleet/config.yaml
   fleet box list
   ```

- The helper the gateway copies into each box is fleet-box as installed
  on the host, and so is each service's package, so the host must be
  linux, on the architecture of Docker's server; and each box
  mounts two folders of the host's, `gateway/` in the fleet home, the
  gateway's boxes' socket, which its helper dials, and
  `box-sockets/<id>/`, the box's own socket, which its programs dial
  (docs/fleet-gateway/index.md),
  so Docker's server must be the host's own, not a remote one or Docker
  Desktop's VM.
