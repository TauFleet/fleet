# fleet/cli

`fleet`, the gateway's command: `fleet serve` runs the gateway
(docs/fleet/index.md); the others are its clients, which show its boxes,
images and services, make, start, stop and remove boxes, run programs and
shells in them, and check, admit and forget the images boxes run.

## Provides

```
fleet serve [--image <image>] [--driver docker|local]
                              run the gateway, until interrupted; the boxes
                              it started run on; its own image, admitted as
                              default, node:26.9.0-trixie unless given
fleet box list [--json]       list the boxes: id, state, image, services,
                              labels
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
fleet service list [--json]   list the services: name, commands, what each is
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

- `fleet serve` keeps the gateway's home in `$FLEET_HOME`, or `~/.fleet`,
  and serves its clients on `fleet.sock` there; the other commands reach
  the gateway at its address, `$FLEET_SOCKET`, or `~/.fleet/fleet.sock`
  (docs/fleet-sdk/index.md).
- `serve` admits `--image`, an image Docker has, as `default`, which each
  box made without an image of its own runs; one that is not compatible is
  said in its log, and each box that needs it is refused until Docker has
  one that is. `--driver local` makes each box a folder in the home, and
  every image this machine itself, and its helper a
  process here, which nothing isolates. It runs until SIGINT or SIGTERM;
  its boxes run on, and their helpers dial the next gateway, but local
  ones, which it stops.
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
  `serve`'s to name.
- `box exec` and `box sh` start the box if it is not started, and leave it
  running; `box sh` puts this terminal in raw mode, and follows its size.
- `--json` prints what the gateway answers, as JSON, in place of the table.
- Exit codes: `0` on success, or `box exec`'s and `box sh`'s program's own;
  `1` when an operation fails, an image checked is not compatible, or no
  gateway answers on the socket; `2` on a
  mistaken command line, with a pointer to `--help`.

## Built on

- `FleetGateway` and `serve`, for `serve`; `@sleepymug/fleet-sdk`, for the
  others (docs/fleet-sdk/index.md).
