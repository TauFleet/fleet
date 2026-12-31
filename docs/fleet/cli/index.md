# fleet/cli

`fleet`, the gateway's clients' command (docs/fleet-gateway/index.md): it logs
in to the gateway at an address, shows the gateway's boxes, images and
services, forgets services, makes, starts, stops and removes boxes, runs
programs and shells in them, shows, makes and removes the volumes they mount
(docs/fleet-gateway/volumes.md), shows the caps one holds and grants and
revokes a box's (docs/fleet-gateway/caps.md), checks, admits and forgets the
images boxes run, shows the models one can use and their providers, logging in
to and out of them (docs/fleet-gateway/models.md), and what was used, manages
the gateway's users and their tokens (docs/fleet-gateway/index.md#users), and
sets one's own password.

## Provides

```
fleet login <address>         reach the gateway at an address, a URL,
                              https://host:port or http://host:port, or a
                              socket's path, saying a user's token, read
                              from stdin, unshown on a terminal; once it
                              answers, write both to the config
fleet box list [--all] [--json]
                              list the boxes one manages, or, --all, every
                              user's, for a holder of fleet:boxes.admin, who
                              stops and removes any too: id, state, image,
                              owner, parent, services
fleet box create [--image <name>] [--env <name>=<value>]...
                 [--mount <volume>:<path>[:ro]]...
                 [--for <box>] [--grant <cap>]... [--revoke <cap>]...
                              make a box, stopped, for a box one manages, or
                              for oneself, holding its defaults of the caps
                              its maker holds, those granted, less those
                              revoked, and print its id; a service's
                              <service>:call gives it the service's client;
                              each volume, by its id or name, mounted at a
                              path in it, for as long as the box is there,
                              :ro to read alone
fleet box start <box>         start a box, which runs until it is stopped
fleet box stop <box>          stop a box
fleet box rm <box>...         remove boxes, running or not
fleet box exec <box> [--cwd <dir>] -- <program> [<arg>...]
                              run a program in a box, started first if it is
                              not, and exit as it does
fleet box sh <box> [-- <program> [<arg>...]]
                              a terminal in a box, started first if it is
                              not, its shell by default
fleet volume list [--all] [--json]
                              list the volumes one holds, or, --all, every
                              user's, for a holder of fleet:volumes.admin,
                              who removes any too: id, name, owner, the
                              boxes that mount it
fleet volume create [<name>]  make a volume, empty, which boxes mount as they
                              are made, called by a name that no other of
                              one's own has, if any, and print its id
fleet volume rm <volume>...   remove volumes, by id or name, with what is in
                              them; one that a box mounts, running or not,
                              stays until the box is removed
fleet caps [--box <box> | --user <user>] [--json]
                              list the caps one holds, or a box one manages
                              does, or, for a holder of fleet:users.admin, a
                              user: cap, what it lets its holder do, and
                              whether its service is not registered now, the
                              cap counting for nothing until it is
fleet caps grant <box> <cap>...
                              grant caps one holds to a box one manages; a
                              service's call gives it the client from its
                              next start
fleet caps revoke <box> <cap>...
                              revoke caps of a box one manages
fleet caps grant --user <user> <cap>...
fleet caps revoke --user <user> <cap>...
                              likewise a user's, for a holder of
                              fleet:users.admin
fleet service list [--away] [--json]
                              list the services, one's own and the public,
                              with those away, if asked: name, mode,
                              commands, what each is
fleet service forget <name>...
                              forget services whose servers are gone for
                              good, one's own by the name, else the public
                              one, for a holder of fleet:services.public:
                              every cap of theirs held is dropped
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
                              none of its own, for a holder of
                              fleet:credentials.public
fleet models logout <provider> [--public]
                              drop one's own credential for a provider, or
                              the public one
fleet models usage [--days <n>] [--all] [--json]
                              what one used in the last 30 days, or n, or,
                              --all, every user did, for a holder of
                              fleet:users.admin, by day and model: calls,
                              tokens in, read from the cache and out, and
                              their cost at list prices
fleet user list [--json]      list the users: id, whether each is the admin,
                              or removed, when it was added; this and what
                              else is of users is for a holder of
                              fleet:users.admin, as the admin is
fleet user add <user>         add a user, and print its first token, first,
                              said this once, which it logs in with
fleet user rm <user>...       remove users that own no box and no volume, with
                              their tokens and caps; their ids are not taken
                              again
fleet user admin <user>       make a user the gateway's admin, in place of
                              the one there is
fleet token list [--user <user>] [--json]
                              list one's own tokens, or, for a holder of
                              fleet:users.admin, any user's: name, when it
                              was made, who made it
fleet token create <name> [--user <user>]
                              make a token of one's own, or, for such a
                              holder, any user's, by a name, and print it,
                              said this once
fleet token rm <name>... [--user <user>]
                              remove tokens, refused from the next call on
fleet password                set one's own password, which one signs in to
                              the gateway's web UI with, read from stdin,
                              unshown on a terminal
```

- The other commands reach the gateway, which `fleet-gateway` runs
  (docs/fleet-gateway/index.md#the-command), at its address,
  `$FLEET_ADDRESS`, a socket's path or a URL, `http://host:port` or
  `https://host:port`, saying `$FLEET_TOKEN`, a user's; or its config
  file's, `~/.config/fleet/config.yaml`, which `fleet login`, or
  `fleet-gateway init`, writes,
  or `~/.fleet/fleet.sock`, saying `$FLEET_TOKEN` or the file's token
  (docs/fleet/index.md#design); the gateway refuses a call without one. One
  sees and drives the boxes it manages, its user's own, and admits images
  holding `fleet:images.admin`, as the admin does, alone
  (docs/fleet-gateway/caps.md).
- `login` is how a client reaches a gateway elsewhere, or another one: it
  calls the gateway at the address, a socket's path from the working
  directory, saying the token, which it reads as a secret, and, once the
  gateway answers to it, writes the two to the config file, in place of
  what it said, its owner's alone, mode 0600 (fleet-service-client's
  `writeClientConfig`); a token the gateway refuses, or an address where
  none answers, writes nothing. `$FLEET_ADDRESS` or `$FLEET_TOKEN`, set,
  is said in place of the file's, which it tells. A token comes from
  `fleet user add`, a new user's first, or `fleet token create`; on the
  gateway's machine, `fleet-gateway init` makes the admin's, and writes the
  config itself.
- `box list` says each box's owner, the user that made it, and its parent,
  the box it was made from, if a program of a box's made it.
- In a box holding `fleet:call`, `fleet` reaches the gateway at the box's
  own socket, `$FLEET_ADDRESS`, as the box, of its owner's, driving the
  boxes made for it, on down (docs/fleet-gateway/fleet.md).
- `image admit`'s description is for the agents in the boxes made from
  the image, whose README says it, as it was when each was made: what the
  image has beyond what every box has, such as `git, curl, python3 and
  ffmpeg`. `default` has none.
- `box create` gives the box its image, an admitted one's name, its
  environment, its maker, `--for`, and its caps: its defaults
  of what its maker holds, `--grant` more, each held by its maker, and
  `--revoke` less; as it starts, it has the client of each service whose
  `call` it holds then. `caps grant` and `caps revoke` change a box's
  after, its service registered or not, a service's `call` its client from
  the box's next start on
  (docs/fleet-gateway/caps.md).
- `service forget` is for a service that will not be back: one whose server
  is away is still one's boxes' and one's own to hold caps of, waited for by
  a run of its agents, and listed as missing, until it is forgotten
  (docs/fleet-gateway/caps.md). `service list --away` says which are not registered
  now; one that is, is refused: its server is stopped first.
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
  that has none of its own, holding `fleet:credentials.public`, as the
  admin does.
- `models providers` says, of each provider, whose credential one's calls
  use: `own`, `public`, set with `--public` or the gateway environment's, or `none`,
  its models then not among those `models` lists.
- `user add` adds a user, then makes its first token, named `first`, and
  prints that token alone on stdout, and on stderr that the user runs
  `fleet login <address>` with it; if the token is not made, the user added
  all the same, it says so, and how to make one. A token is said once, as
  `user add` or `token create` makes it: the gateway tells none again.
- `user rm` is refused for a user that owns a box, saying which, and for the
  admin, until `user admin` names another; what goes with a user, and
  what one may do of tokens, is docs/fleet-gateway/index.md#users'. `user
  list` keeps those removed, as `removed`, since no user is added by the id
  of one.
- `token list`, `token create` and `token rm` are of the caller's own user,
  unless `--user` names another, for a holder of `fleet:users.admin`; a
  box's program needs it for its owner's too.
- `password` asks for it twice on a terminal, and reads it once from another
  stdin. It ends one's sessions, and leaves one's tokens
  (docs/fleet-gateway/index.md#sessions).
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
