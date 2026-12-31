# Deploying fleet

The gateway, `fleet-gateway`, which keeps the boxes, Docker containers each
with fleet's helper, which it copies in from what is installed, the images
they run, and the services that plug into them, and calls models for its
users (docs/fleet-gateway/index.md); and its clients' command, `fleet`.

## What it needs

- linux, on the architecture of Docker's server, with Docker on the PATH:
  the helper the gateway copies into each box is fleet-box as installed on
  the host, and so is each service's package; and each box mounts two
  folders of the host's, `gateway/` in the fleet home, the gateway's boxes'
  socket, which its helper dials, and `box-sockets/<id>/`, the box's own
  socket, which its programs dial (docs/fleet-gateway/index.md), so Docker's
  server must be the host's own, not a remote one or Docker Desktop's VM.
- Node 22.18 or later, and npm or pnpm.
- `tar` on the PATH, GNU's, BSD's or busybox's, as on every machine a client of the
  gateway copies trees on, the gateway's packages coming in through it too
  (docs/fleet-protocol/pack.md).

## Installing it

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
   `@fleet/notes`, every box made while it is served then has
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

3. Its admin, once, before it runs, as the user that runs it: `fleet-gateway init`
   makes this machine's user's name the admin, granted what the admin is
   granted, as checking and admitting images (docs/fleet-gateway/caps.md),
   or the user it names, and writes the client config,
   `~/.config/fleet/config.yaml`, with the gateway's socket and a token of
   the admin's, since every call says a user's token
   (docs/fleet-gateway/index.md#users):

   ```
   fleet-gateway init
   ```

4. The gateway, in a terminal, or as a service (below), its home
   `~/.fleet` unless `$FLEET_HOME` names another, one gateway a home
   (docs/fleet-gateway/index.md#the-command); and, beside it, each service,
   such as fleet-notes:

   ```
   fleet-gateway
   fleet-notes
   ```

   Its clients on this machine reach it as the client config says
   (docs/fleet/index.md).

## Images

Any image with `/bin/sh`, and `kill`, `bash`, `tar` and Node 22.18 or
later on its PATH, for Docker's platform, may be admitted beside the gateway's own, by a
name a box is made with (docs/fleet/cli/index.md), once the gateway runs, by
the admin, holding `fleet:images.admin`:

```
fleet image check <image>
fleet image admit <name> <image> --description '<what it has>'
```

The description is what the README of each box made from the image tells
the box's agent it has, such as `git, curl and python3`. The gateway runs
each box's helper through the image's entrypoint, if it has one, as root,
so an entrypoint that starts what the image's tools need, such as a license
server, and then runs what it is given, as `exec "$@"`, runs in every box;
the image's environment, its `ENV`, is every process's in the box, however
it is started, as none is a login shell, and no profile is read. The gateway
admits an image by its id: one built again is used once admitted again.

## Its config file

What the command line does not say, `~/.config/fleet-gateway/config.yaml`
says, unless `$FLEET_GATEWAY_CONFIG` or `--config` names another
(docs/fleet-gateway/index.md#the-command); the gateway reads it as it
starts, so a change takes a restart:

```yaml
lanes: 12                             # calls of models at once, at most, for every user
retry: {retries: 5, maxDelayMs: 60000} # a call tried again while none of its response reached its caller
providers:
  openai-codex:                       # overrides of pi-ai's own models
    modelOverrides:
      gpt-6.3-astra: {contextWindow: 1000000}
  local:                              # a custom provider, OpenAI-compatible
    api: openai-completions
    baseUrl: http://localhost:11434/v1
    apiKey: OLLAMA_API_KEY
    models: [{id: llama3.1:8b, contextWindow: 128000}]
```

An override of a model the installed pi-ai does not list changes nothing,
so a model a later pi-ai brings may be overridden before it comes.

## Models

Signed in to a provider, once, by the admin for every user, or by each user
for itself, with the provider's own login, run by the gateway, from
wherever the client is, the gateway keeping the credential
(docs/fleet-gateway/models.md):

```
fleet models providers                          # each provider, and whose credential one's calls use
fleet models login anthropic --oauth --public   # every user's, fleet:credentials.public's to set
fleet models login openai --api-key             # one's own
fleet models
```

A key in the gateway's environment, as `ANTHROPIC_API_KEY`, is a public
credential too.

The models of pi-ai's providers are pi-ai's catalog, and fleet-gateway takes
pi-ai within its major version, so a model pi-ai adds comes with an update
of the install, then a restart, with no release of the gateway's:

```
npm update --global @sleepymug/fleet-gateway
```

A model's context window, or what else pi-ai says of it, is overridden in
the config file (above).

## Clients elsewhere

The gateway always serves its clients on `fleet.sock` in its home, its
owner's alone, and its boxes on their own sockets; and on a TCP port too,
beside the socket, `http://127.0.0.1:10000`, this machine's alone, unless
`--listen` says another. A TCP
port needs the docker driver, whose boxes are isolated from the host, and
plain `http://` off the loopback is said in its log, its calls' tokens and
passwords crossing the network in the clear; so a port other machines reach is
`https://`, with a certificate and its key:

```
fleet-gateway --listen https://0.0.0.0:10000 --tls-cert cert.pem --tls-key key.pem
```

or, the same, in its config file, so that `fleet-gateway` alone serves it
so:

```yaml
listen: https://0.0.0.0:10000
tls: {cert: /etc/fleet/cert.pem, key: /etc/fleet/key.pem}
```

Each person has a user of its own, which the admin adds from its own client
once the gateway runs, given its first token, printed this once
([Users](#users)):

```
fleet user add alice
```

Where alice is, `@sleepymug/fleet` alone, logged in to the gateway's
address with that token, which `fleet login` asks for, and writes, once the
gateway answers to it, with the address, in her client's config file,
`~/.config/fleet/config.yaml`, hers alone:

```
fleet login https://fleet.example:10000
fleet box list
```

Every client of the gateway's, the `fleet` command, tau's fleet adaptor,
a harness, finds it the same way (docs/fleet/index.md): `$FLEET_ADDRESS`
and `$FLEET_TOKEN`, the two together; else the client config file,
`$FLEET_CONFIG`, or `~/.config/fleet/config.yaml`, which it takes only if
it is its owner's alone, mode 0600 or 0400:

```yaml
address: https://fleet.example:10000   # or a socket's path
token: <a user's token>
```

A file mounted into a container as a secret keeps its mode (Compose's
secrets are 0444 unless given `mode: 0400`). A gateway's certificate signed
by a CA of its own is trusted with `$NODE_EXTRA_CA_CERTS`, the CA's
certificate's file.

## The web UI

On its TCP port, the gateway serves its web UI too (docs/fleet-web/index.md), at
`/ui/`, where each user manages what is its own, and the admin the users, the
images and what every user shares. Unless the config says another port, that is
http://127.0.0.1:10000/ui/, for a browser on this machine alone; `listen: none`
serves no port, and no UI.

One signs in with a password, which it sets first, from its own client:

```
fleet password
```

or, with no client, by signing in with its token, and setting one there. A user
that forgot its own does the same, with a new token from the admin
(`fleet token create <name> --user <user>`).

A proxy in front of the gateway, as one that ends TLS, must pass on WebSockets,
and the `Host` it was asked by, or no terminal opens: a browser says of a
WebSocket only which page opened it, which the gateway holds against `Host`.

## Users

The admin manages the users from its own client, while the gateway runs
(docs/fleet-gateway/index.md#users). Each user makes its own tokens. One for
each machine is best, so that a lost one can be removed alone:

```
fleet user list
fleet user add alice                    # prints her first token, this once
fleet token create laptop               # one's own, for another machine
fleet token rm laptop                   # refused from the next call on
```

**A user who left.** Remove its boxes, since a user is not removed while it owns
one, then the user, whose tokens and sessions go with it:

```
fleet box list --all
fleet box rm box-…
fleet user rm alice
```

**An admin that lost its token.** Stop the gateway, and make another token on
its machine. `init` does not overwrite a client config that holds a token, so
move that aside first:

```
mv ~/.config/fleet/config.yaml ~/.config/fleet/config.yaml.old
fleet-gateway init
```

## Running it as a service

The gateway runs until interrupted, as its user, a systemd user unit, for
one, with its PATH reaching what pnpm or npm installed, and Docker:

```ini
# ~/.config/systemd/user/fleet-gateway.service
[Unit]
Description=fleet's gateway

[Service]
ExecStart=%h/.local/share/pnpm/bin/fleet-gateway
Environment=PATH=%h/.local/share/pnpm/bin:/usr/local/bin:/usr/bin:/bin
Restart=on-failure

[Install]
WantedBy=default.target
```

```
systemctl --user enable --now fleet-gateway
loginctl enable-linger "$USER"       # running without a login
```

Restarting it, as after an upgrade or a change of its config, keeps every
box: the boxes run on, their helpers, and each service's server, dialing
the next gateway on their own, which knows the boxes its database has
(docs/fleet-gateway/index.md); a call made while it is down fails.

A newer gateway brings the home's database along as it starts, having kept a
copy, `fleet.db.v<n>`, beside it, and an older one then refuses it: going back
takes that copy in place of `fleet.db`, and of a `fleet.db-wal` left beside
it, with no gateway running
(docs/fleet-gateway/index.md#the-database).
