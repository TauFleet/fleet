# The box README as an index of services

A box's README (docs/fleet-gateway/index.md) is fleet's part, then every service's
part, whole, one after another. With a few services it is short; with many,
an agent reads them all to find the one it needs.

We may want the README to hold fleet's part and one short entry for each
service, what it does, its commands, and where its own part is, such as the
README beside a made client's `index.d.ts`, so that an agent reads a
service's part only when it uses the service.
