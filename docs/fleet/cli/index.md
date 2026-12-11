# fleet/cli

`fleet`, the gateway's clients' command (docs/fleet-gateway/index.md): it
shows the gateway's boxes, images and services, makes, starts, stops and
removes boxes, runs programs and shells in them, and checks, admits and
forgets the images boxes run.

## Provides

```
fleet box list [--json]       list the boxes: id, state, image, owner,
                              services, labels
fleet box create [--image <name>] [--label <key>=<value>]... [--service <name>]...
                 [--env <name>=<value>]...
                              make a box, stopped, and print its id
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
                              name, mode, kind, commands, what each is
fleet image check <image>     check an image Docker has against what a box
                              needs, and exit 1 unless it has it all
fleet image admit <name> <image> [--description <text>]
                              check an image Docker has, and admit it by a
                              name, which a box is made with; the
                              description, what it has, is its boxes'
                              README's
fleet image list [--json]     list the images admitted: name, image, Node
fleet image rm <name>...      forget images' names
```

- The commands reach the gateway, which `fleet-gateway` runs
  (docs/fleet-gateway/index.md#the-command), at its address,
  `$FLEET_ADDRESS`, a socket's path or a URL, `http://host:port` or
  `https://host:port`, saying `$FLEET_TOKEN`, a user's; or its config
  file's, `~/.config/fleet/config.yaml`, which `fleet-gateway init` writes,
  or `~/.fleet/fleet.sock`, saying `$FLEET_TOKEN` or the file's token
  (docs/fleet/index.md#design); the gateway refuses a call without one. A user sees and drives
  the boxes it made alone, and admits no image (docs/fleet-gateway/index.md#users).
- `box list` says each box's owner, the user that made it.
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
- `--json` prints what the gateway answers, as JSON, in place of the table.
- Exit codes: `0` on success, or `box exec`'s and `box sh`'s program's own;
  `1` when an operation fails, an image checked is not compatible, no
  gateway answers at the address, or it knows no user by the token; `2` on a
  mistaken command line, with a pointer to `--help`.

## Built on

- `Fleet`, the fleet SDK's client of the gateway (docs/fleet/index.md).
