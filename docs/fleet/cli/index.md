# fleet/cli

`fleet`, the gateway's clients' command (docs/fleet-gateway/index.md): it
logs in to the gateway at an address, shows the gateway's boxes, images and services, makes, starts, stops and
removes boxes, runs programs and shells in them, checks, admits and
forgets the images boxes run, and shows the models one can use and their
providers, logging in to and out of them (docs/fleet-gateway/models.md).

## Provides

```
fleet login <address>         reach the gateway at an address, a URL,
                              https://host:port or http://host:port, or a
                              socket's path, saying a user's token, read
                              from stdin, unshown on a terminal; once it
                              answers, write both to the config
fleet box list [--json]       list the boxes: id, state, image, owner,
                              parent, services, labels; with --json, the
                              capabilities each holds too
fleet box create [--image <name>] [--label <key>=<value>]... [--service <name>]...
                 [--env <name>=<value>]... [--grant <capability>]...
                              make a box, stopped, and print its id; it
                              holds the capabilities granted, each one the
                              caller holds, or, granted none, what its
                              services bring
fleet box start <box>         start a box, which runs until it is stopped
fleet box stop <box>          stop a box
fleet box rm <box>...         remove boxes, running or not
fleet box exec <box> [--cwd <dir>] -- <program> [<arg>...]
                              run a program in a box, started first if it is
                              not, and exit as it does
fleet box sh <box> [-- <program> [<arg>...]]
                              a terminal in a box, started first if it is
                              not, its shell by default
fleet service list [--json]   list the services, one's own and the public:
                              name, mode, commands, what each is
fleet image check <image>     check an image Docker has against what a box
                              needs, and exit 1 unless it has it all
fleet image admit <name> <image> [--description <text>]
                              check an image Docker has, and admit it by a
                              name, which a box is made with; the
                              description, what it has, is its boxes'
                              README's
fleet image list [--json]     list the images admitted: name, image, Node
fleet image rm <name>...      forget images' names
fleet models [--json]         list the models one can use now: id, context
                              window, name
fleet models providers [--json]
                              list the providers: name, whose credential
                              one's calls use, own, public or none, how one
                              logs in, what each is
fleet models login <provider> [--api-key|--oauth] [--public]
                              log in to a provider, here, its credential
                              one's own, or, --public, every user's that has
                              none of its own, an operator's to set
fleet models logout <provider> [--public]
                              drop one's own credential for a provider, or
                              the public one
```

- The other commands reach the gateway, which `fleet-gateway` runs
  (docs/fleet-gateway/index.md#the-command), at its address,
  `$FLEET_ADDRESS`, a socket's path or a URL, `http://host:port` or
  `https://host:port`, saying `$FLEET_TOKEN`, a user's; or its config
  file's, `~/.config/fleet/config.yaml`, which `fleet login`, or
  `fleet-gateway init`, writes,
  or `~/.fleet/fleet.sock`, saying `$FLEET_TOKEN` or the file's token
  (docs/fleet/index.md#design); the gateway refuses a call without one. A user sees and drives
  the boxes it made alone, and admits no image (docs/fleet-gateway/index.md#users).
- `login` is how a client reaches a gateway elsewhere, or another one: it
  calls the gateway at the address, a socket's path from the working
  directory, saying the token, which it reads as a secret, and, once the
  gateway answers to it, writes the two to the config file, in place of
  what it said, its owner's alone, mode 0600 (fleet-service-client's
  `writeClientConfig`); a token the gateway refuses, or an address where
  none answers, writes nothing. `$FLEET_ADDRESS` or `$FLEET_TOKEN`, set,
  is said in place of the file's, which it tells. A token comes from
  `fleet-gateway token create` on the gateway's machine, where
  `fleet-gateway init` writes the config itself.
- `box list` says each box's owner, the user that made it, and its parent,
  the box it was made from, if a program of a box's made it.
- `box create --grant` grants the box made each capability named, each one
  the caller holds, in place of what its services bring; `box list --json`
  says what each box holds, `grants` (docs/fleet-gateway/caps.md).
- In a box made with the gateway's own service `fleet`, `fleet` reaches the
  gateway at the box's own socket, `$FLEET_ADDRESS`, as the box, which
  does what it holds alone, the boxes it made among it
  (docs/fleet-gateway/fleet.md).
- `image admit`'s description is for the agents in the boxes made from
  the image, whose README says it, as it was when each was made: what the
  image has beyond what every box has, such as `git, curl, python3 and
  ffmpeg`. `default` has none.
- `box create` gives the box its image, an admitted one's name, its
  labels, its environment, and the services it has, each registered now.
- `image check` and `image admit` take an image as Docker names it, which
  Docker must have, since the gateway pulls none, and print the
  compatibility check's report, a requirement a line, as `image admit`
  does when it refuses one:

  ```
  python:3.12.12-slim-bookworm  sha256:593bd06efe90…
    ok    platform  linux/x64
    ok    sh  /bin/sh
    ok    kill  kill, in sh
    ok    bash  /usr/bin/bash
    fail  node  needs node 22.18 or later on the PATH, found none
  not compatible
  ```

  An image admitted by a name takes the place of what had it; `image rm`
  forgets a name, and the boxes made from it run on. `default` is
  `fleet-gateway`'s to name.
- `box exec` and `box sh` start the box if it is not started, and leave it
  running; `box sh` puts this terminal in raw mode, and follows its size.
- `models login` runs the provider's login, pi-ai's, in the gateway, and
  talks with it here: it prints what the login tells on stderr, a note and
  its links, a page to open in a browser, a device code and where to enter
  it, its progress, and reads each answer it asks from stdin, a secret not
  shown as it is typed, a choice by its number or its id; a login whose
  browser is sent back to the gateway's machine, which a browser here may not
  reach, also asks for the code or the address it was sent back to, which is
  pasted here. It logs in by the provider's one way, or by `--api-key` or
  `--oauth`, said for a provider that has both. An interrupt gives it up.
  `--public` sets, or `logout --public` drops, the credential of every user
  that has none of its own, an operator's.
- `models providers` says, of each provider, whose credential one's calls
  use: `own`, `public`, an operator's or the gateway environment's, or `none`,
  its models then not among those `models` lists.
- `--json` prints what the gateway answers, as JSON, in place of the table.
- Exit codes: `0` on success, or `box exec`'s and `box sh`'s program's own;
  `1` when an operation fails, an image checked is not compatible, no
  gateway answers at the address, or it knows no user by the token; `2` on a
  mistaken command line, with a pointer to `--help`; `141` when the reader of
  its output is gone, as `fleet … | head` leaves it once it read its lines,
  ending at once, saying nothing, as a program that SIGPIPE ends, which Node
  ignores.

## Built on

- `Fleet`, the fleet SDK's client of the gateway (docs/fleet/index.md).
