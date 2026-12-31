# fleet-web

The web UI, `@sleepymug/fleet-web`: a person's way to manage what the gateway
keeps, in a browser. It is a client like any other: it calls the gateway's API,
`fleet.gateway.v1`, and tau's, as the user signed in, and has no call of its own.
What it needs that the API lacks is added to the API, for the `fleet` command
and the SDK to have too.

The package is the UI as built, `dist/`, files that fleet-gateway serves on its
TCP port, at `/ui/` (docs/fleet-gateway/index.md#sessions).

## Pages

| Address | What it shows | What is done there |
|---|---|---|
| `/ui/boxes` | The user's boxes, or, holding `fleet:boxes.admin`, every user's | Start, stop, remove; another user's, stop and remove alone |
| `/ui/boxes/new` | | Make a box: its image, environment and volumes |
| `/ui/boxes/<id>` | A box of the user's, and its caps | The same, and grant and revoke its caps |
| `/ui/boxes/<id>/terminal` | A shell in the box, started | |
| `/ui/volumes` | The user's volumes and the boxes that mount each, or, holding `fleet:volumes.admin`, every user's | Make one, by a name or none; remove one that no box mounts |
| `/ui/agents`, `/ui/runs/<id>` | The agents the user can call and their runs; what a run's agent did | Release a run |
| `/ui/services` | The services, those away too | Forget one that is away |
| `/ui/images` | The images admitted | Holding `fleet:images.admin`, check and admit one, or forget it |
| `/ui/models` | The providers and the models the user can use | Log in and out, for the user, or, holding `fleet:credentials.public`, for every user |
| `/ui/usage` | What was used by day, the user's, or, holding `fleet:users.admin`, every user's | |
| `/ui/users`, `/ui/users/<id>` | Holding `fleet:users.admin`, the users; one's tokens and caps | Add, remove, make the admin; make and remove tokens; grant and revoke caps |
| `/ui/account` | The user signed in, its tokens and caps | Set the password; make and remove tokens |

What a user may not do is not shown it; the gateway checks each call all the
same.

## How it is organized

| Folder of `src/` | What it is | What it may import |
|---|---|---|
| `api/` | The gateway's API: how it is called, who is signed in, and a terminal's WebSocket. Nothing else knows how a call is made. | nothing of the others |
| `ui/` | Parts any page is made of, tables, forms, dialogs and buttons, and the styles. They know nothing of fleet. | nothing of the others |
| `features/<name>/` | What is shown and done of one kind of thing, a folder each, as the API has a service each. | `api/`, `ui/` |
| `app/` | The pages by their addresses, what is on every page, and the gate, which shows where to sign in. | all of them |

- **A feature knows no other.** A page that shows two, as a box with its caps, is
  put together in `app/pages.tsx`. ESLint fails an import that crosses, as the
  repository's `eslint.config.js` has it.
- **What the gateway says is asked for, never kept in step by hand.** TanStack
  Query keeps what is shown. Once anything is done, everything shown is asked
  for again, since one thing done may change any other. What changes on its own,
  as boxes and runs, is asked for every few seconds.
- **What cannot be undone asks first**, saying what goes with it
  (`ui/action-button.tsx`).
- **The styles are plain**: one sheet, the system's font, light or dark as the
  system is.

## Developing it

```
pnpm build                                            # the packages, and the UI
pnpm --filter @sleepymug/fleet-web dev                # the UI alone, made again as its sources change
FLEET_WEB_GATEWAY=http://127.0.0.1:10000               # the gateway that calls go to, that one by default
```

Its tests are of two kinds:

- **In a component's reach** (`src/**/*.test.tsx`, `pnpm test`): Vitest and
  Testing Library in jsdom, over an API in memory (`src/testing/render.tsx`),
  whose answers are the test's, for what is hard to bring about with a real
  gateway.
- **In a browser** (`e2e/` of the repository, `pnpm test:web`): Playwright's
  Chromium, against a gateway of each test's own, with the packages as built,
  for what a person does, for each page's accessibility, by axe, in light and in
  dark, and for what a browser alone shows, as which requests a session goes
  along with. The browser comes with
  `pnpm exec playwright install chromium-headless-shell`.

## Not yet

- A run is not started here: a call of an agent goes up as a stream, which a
  browser cannot send.
- A box's files are reached by its terminal alone.
