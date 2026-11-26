# fleet-notes

A service of fleet's gateway (docs/fleet/services/index.md), and the
example of one: a notebook of short notes, each with tags to find it by
later. Each box made with it has a notebook of its own, which fleet-notes
keeps in memory while it runs, so the notes outlast the box's processes,
not the server's: a demo keeps nothing anywhere; a box made later has a
notebook of its own.
It is a schema and a server alone: a box's programs use its client. How
to write a service such as it: docs/fleet/services/writing.md.

## Provides

`@sleepymug/fleet-notes` (`services/notes`):

- `proto/notes/v1/notes.proto`, `notes.v1.Notes`: `Add { text, tags }`,
  which keeps a note and answers it, `{ id, text, tags, written }`, its
  number, which no other note of its notebook has, what it says, its tags,
  and when it was kept; and `Tagged { tag }`, the notes with the tag, oldest
  first.
- The command `fleet-notes`, which serves the service to the gateway, at
  its address as fleet-sdk finds it (docs/fleet-sdk/index.md), until
  interrupted.
- `@sleepymug/fleet-notes/service`: `notesService(notebooks)`, the service as
  fleet-sdk's `serve` takes it.

## Design

- **A box's notebook** is named by the box's id, as the gateway says it
  (fleet-sdk's `boxOf`), never as the box does, so a box reaches only its
  own; a call from a client, not a box, is refused.
- **Its schema** is generated with `pnpm gen`, `buf generate`: its code in
  `src/gen`, protoc-gen-es's, and the schema itself, with its comments, as
  `src/gen/descriptors.ts`, fleet-sdk's `protoc-gen-fleet`'s, which it
  stages.

## Built on

- `@sleepymug/fleet-sdk`'s `serve` and `boxOf`.
- `@sleepymug/fleet/testing`'s `TestGateway`, for its test.

## How it runs

With `fleet serve` running, `fleet-notes` registers the service, and a box
made with it, `fleet box create --service notes`, has its client. In the
box, `fleet box sh <box>`:

```
# mkdir -p /fleet/programs && cat > /fleet/programs/shop.mts
import { notes } from '@fleet/notes'
await notes.add({ text: 'buy milk', tags: ['shop'] })
console.log((await notes.tagged({ tag: 'shop' })).notes.map(note => note.text))
^D
# node /fleet/programs/shop.mts
[ 'buy milk' ]
# curl -s --unix-socket /run/fleet/box/services.sock -H 'content-type: application/json' -d '{"tag":"shop"}' http://fleet/services/notes/notes.v1.Notes/Tagged
{"notes":[{"id":1,"text":"buy milk","tags":["shop"],"written":"2026-11-13T06:12:53.918Z"}]}
```
