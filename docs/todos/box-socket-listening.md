# When a box's own socket listens

The gateway serves each box's own socket (docs/fleet-gateway/index.md) from the
box's making until its removal, whether the box runs or not: an idle
listener is one file descriptor, and serving it always leaves no race
between a box's start and its programs' first calls.

We may want to serve it only while the box runs, as a gateway with many
boxes, most of them stopped, holds a descriptor for each.
