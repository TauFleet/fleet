# Installing fleet

The gateway, `fleet-gateway`, which keeps the boxes, Docker containers each
with fleet's helper, which it copies in from what is installed, the images
they run, and the services that plug into them, and calls models for its
users (docs/fleet-gateway/index.md); and its clients' command, `fleet`.

On linux, with Docker on the PATH:

1. The gateway, `fleet-gateway`:

   ```
   npm install --global @sleepymug/fleet-gateway
   ```

   Its clients' command, `fleet`, and the SDK, on this machine as on any
   other a client is on:

   ```
   npm install --global @sleepymug/fleet
   ```

   And, if wanted, the example service, fleet-notes, whose client,
   `@fleet/notes`, every box made with it then has
   (https://github.com/TauFleet/notes):

   ```
   npm install --global @sleepymug/fleet-notes
   ```

   pnpm's `pnpm add --global` installs each the same; none needs its build
   scripts approved.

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

   and, where alice is, `@sleepymug/fleet` alone, logged in to the
   gateway's address with her token, which `fleet login` asks for, and
   writes, once the gateway answers to it, with the address, in her
   client's config file, `~/.config/fleet/config.yaml`, hers alone; or the
   two in `$FLEET_ADDRESS` and `$FLEET_TOKEN`:

   ```
   fleet login https://fleet.example:7443
   fleet box list
   ```

   A gateway's certificate signed by a CA of its own is trusted with
   `$NODE_EXTRA_CA_CERTS`, the CA's certificate's file.

6. If wanted, its models (docs/fleet-gateway/models.md): signed in to a
   provider, once, by an admin for every user, or by each user for itself,
   with the provider's own login, run by the gateway, from wherever the
   client is, the gateway keeping the credential:

   ```
   fleet models providers                       # each provider, and whose credential one's calls use
   fleet models login anthropic --oauth --public   # every user's, an admin's to set
   fleet models login openai --api-key             # one's own
   fleet models
   ```

   A key in the gateway's environment, as `ANTHROPIC_API_KEY`, is a public
   credential too; and a local server, or another OpenAI-compatible one, is
   a custom provider in the gateway's config file, with `lanes`, how many
   calls of models run at once:

   ```yaml
   lanes: 4
   providers:
     local:
       api: openai-completions
       baseUrl: http://localhost:11434/v1
       apiKey: OLLAMA_API_KEY
       models: [{id: llama3.1:8b, contextWindow: 128000}]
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
