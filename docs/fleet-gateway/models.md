# fleet/models

The models the gateway calls for its users (docs/fleet-gateway/index.md):
it runs pi-ai (https://github.com/earendil-works/pi, `@earendil-works/pi-ai`)
itself, with pi-ai's own providers, their models as its config overrides
them, and the custom ones its config names, and
keeps the credentials it calls them with, each user's own and the public
ones, so that a harness calls a model through the gateway, with pi-ai's own
wire, pi-messages, and holds no credential itself. Of models, the gateway
knows pi-ai's API and wire, through its package, and nothing more.

## Provides

- **`POST /models/messages`**, on the clients' socket and the TCP port,
  and on the own socket of a box holding `fleet:call`, as the box, for its
  owner (docs/fleet-gateway/fleet.md), each caller holding it: a call
  of a model, in pi-messages, exactly as pi-ai's pi-messages client speaks
  it, so that one calls the gateway's models as any pi-messages backend's,
  its models' `baseUrl` the gateway's origin and `/models`, its key the
  caller's token, or, from a box, any, which the box's socket does not read.
  The call:

  | Part | What it is |
  |---|---|
  | `authorization: Bearer <token>` | The caller's token, as every call of a client's says one ([Users](index.md#users)). |
  | `fleet-run` | The tau run the call is for, if it is for one, as the gateway's service `tau` names runs, `<service>/<id>` (docs/fleet-gateway/tau.md): accepted only when the service it names is one the caller's user serves now, its own private one or a public one it serves, else refused, `permission_denied`; kept with the call's usage. |
  | its body | JSON, `{ model, context, options }`: `model`, `<provider>/<id>`, as `List` gives it, such as `anthropic/claude-sonnet-4-5`; `context`, the conversation, as pi-ai normalizes it; `options`, what the client asks of the response, `temperature`, `maxTokens`, `reasoning`, `cacheRetention`, `sessionId` and `toolChoice`, as pi-ai's `streamSimple` takes them. |

  The answer is a stream of server-sent events, each `data:` a pi-messages
  event as JSON, the last `done`, with the response's usage, or `error`,
  with its usage and its message, and, beside pi-messages' own fields,
  `failure`, why it failed, and whether the caller may try again (Failures
  and retries, below). A call is answered as
  soon as it is taken, before it waits for a lane; from then until its end,
  the stream says an SSE comment, `:`, every 15 seconds,
  `MODELS_HEARTBEAT_MS`, which a pi-messages client passes over, so that a
  caller that hears nothing for longer knows the connection is gone, while
  one whose call waits, for a lane, for its provider, or to try its provider
  again, hears it is alive. A call refused before its stream is answered as
  pi-ai's client reads one, its HTTP status and `{ "error": { "message",
  "code" } }`, `code` a Connect code's name: `unauthenticated`, a call
  without a user's token; `invalid_argument`, a body that is no such call,
  or a run named otherwise; `permission_denied`, a run of a service the
  caller's user does not serve; `not_found`, a model no provider has;
  `failed_precondition`, a provider the caller has no credential for, of its
  own or public.

- **`fleet.gateway.v1.Models`** (packages/fleet-protocol/proto/fleet/gateway/v1/models.proto),
  a gateway API beside `Boxes`, `Images` and `Services`:

  | Method | What it does |
  |---|---|
  | `List {}` | The models the caller can use now, those of each provider it has a credential for, its own or the public one, as pi-ai has them available with it: each its id, `<provider>/<model>`, and pi-ai's description of it, its `Model`, as JSON, without the headers its provider is called with. |
  | `Providers {}` | Every provider the gateway offers, by name: what pi-ai calls it, its ways of having a credential as pi-ai has them, an API key, OAuth, each with pi-ai's name and label for it and whether one logs in by it, and whose credential the caller's calls of it use, `OWN`, `PUBLIC` or `NONE`; no secrets. |
  | `Login { provider, method, public }`, a stream | pi-ai's login of a provider, relayed (`api/logins.ts`): the request names the provider, the way, `API_KEY` or `OAUTH`, and whether the credential is the public one, which only a holder of `fleet:credentials.public` sets (docs/fleet-gateway/caps.md), `permission_denied` to another; the gateway runs pi-ai's login with an interaction of its own, sending the client the login's id, first, then each event the login tells, a note with its links, a page to open, a device code, or progress, and each prompt it asks, text, a secret, a choice or a pasted code, with an id; a prompt the login no longer waits on is withdrawn, by its id; and the call ends with the credential stored, its provider, way and scope, or fails as the login does. Cancelling the call cancels the login. |
  | `Answer { login, prompt, value }` | Answer a prompt of a login of the caller's own, a box none of its owner's, by their ids, in a call of its own, since a browser cannot send as it receives. |
  | `Logout { provider, public }` | Drop the caller's own credential for the provider, or the public one, a holder's of `fleet:credentials.public` to drop; a credential the gateway's environment gives stays. |
  | `Usage { since, all }` | What was used from `since` on, by day, UTC, by user and by model: attempts, those that failed, tokens and their cost, the caller's user's, or, `all`, every user's, for a holder of `fleet:users.admin`. |

  A login that needs a browser runs where the gateway is: pi-ai's OAuth
  flows that wait on a callback at a port of the gateway's machine also ask,
  beside it, for the code or the address the browser was sent back to,
  `manual_code`, which the relay asks the client like any prompt, so that a
  browser on another machine than the gateway's signs in too; the prompt is
  withdrawn once the callback is reached first.

## Design

- **pi-ai is the gateway's.** It is a dependency of fleet-gateway alone;
  neither the fleet SDK nor a box has any of it. Each **scope**, the public
  one and each user's, is a pi-ai `Models` collection of its own
  (`models/models.ts`), with every one of pi-ai's providers and the custom
  ones, on the scope's credentials: the public one sees the gateway's
  environment, as pi-ai's ambient auth, its variables and files; a user's
  sees none of it.
- **Credentials.** A user's calls of a provider use its own credential for
  it, if it has one, else the public one, if there is one: one a holder of
  `fleet:credentials.public` logged in with `public`, or what the gateway's environment gives, as
  `ANTHROPIC_API_KEY`, or a custom provider's key in the config. A call goes
  to the scope of the credential it uses, where pi-ai resolves it, refreshing
  an OAuth token as needed and keeping the one it refreshed. Each scope's
  credentials are pi-ai's `CredentialStore`, a file of the gateway's home
  (`models/credentials.ts`), `models/credentials/public.json` and
  `models/credentials/users/<user>.json`, by provider, as pi's `auth.json`
  has them: its user's alone, mode 0600, in folders mode 0700, and written
  whole to a file of its own and renamed into place, the gateway its one
  writer, each provider's changes one after another.
- **Custom providers** come from the gateway's config file
  (`models/providers.ts`), each as pi's `models.json` has a provider, made
  with pi-ai's `createProvider` and the implementation of its API pi-ai
  has: one of a name of pi-ai's own takes its place.

  ```yaml
  providers:
    local:                                # its name, which its models' ids begin with
      api: openai-completions             # an API of pi-ai's: openai-completions, openai-responses,
                                          # anthropic-messages, google-generative-ai, pi-messages, ...
      baseUrl: http://localhost:11434/v1
      apiKey: OLLAMA_API_KEY              # an environment variable's name, whose value it is,
                                          # or the key itself: the public credential
      headers: {x-team: research}         # what its calls say besides
      compat: {supportsDeveloperRole: false}
      models:
        - id: llama3.1:8b                 # each of pi-ai's Model in part, as models.json has it:
          name: Llama 3.1 8B              # name, api, baseUrl, reasoning, input, cost,
          contextWindow: 128000           # contextWindow, maxTokens, headers, compat, ...
          maxTokens: 32000
  ```

  A model says what pi-ai's `Model` has, its id first; what it leaves out
  is as pi has it: its name its id, no reasoning, text in, no cost, a
  context window of 128000 and 16384 tokens out; its API, place, headers
  and compatibility settings over its provider's. A provider without an
  `apiKey` has no public credential until the admin logs in to it, `fleet
  models login <provider> --public`.
- **Overrides of pi-ai's own models** come from the same `providers`, as
  pi's `models.json` has them: an entry without `models`, named as one of
  pi-ai's providers, says `modelOverrides` alone, each by a model's id, its
  fields over the model's own, as pi merges them: `cost`,
  `thinkingLevelMap`, `promptCache`, `samplingParams` and `headers` key by
  key, `inputLimits` and its images a level deeper, `compat` with its
  routing and chat template settings a level deeper, `name`, `reasoning`,
  `input`, `contextWindow` and `maxTokens` whole. The provider's other
  models, and the rest of it, are as pi-ai has them; an entry naming no
  provider of pi-ai's fails the gateway as it opens. `Models.List` gives a
  model so overridden, and a call of it is made with it.

  ```yaml
  providers:
    openai-codex:
      modelOverrides:
        gpt-6.2-astra: {contextWindow: 1000000}
  ```
- **Lanes** (`models/lanes.ts`): `lanes` in the config file, a whole number
  of at least 1, caps the attempts at providers that run at once, one pool
  for every call of every user, first come first served; none said, there is
  no cap. An attempt holds a lane from before it reaches its provider until
  its response ends, however it ends, the caller gone among the ways; the
  wait before a call's next attempt holds none, and a call given up while it
  waits takes none.
- **Failures and retries** (`models/failure.ts`, `models/retries.ts`). The
  gateway owns the connection to a model's provider, and is the one that
  tries a call of it again: the layer just above the one that failed, which
  alone sees what the provider answered, its status and headers, and alone
  knows whether any of the response has been sent on. Its caller tries
  again only what the gateway could not, so that their tries never
  multiply.
  - **What failed.** An attempt's failure is read from what the gateway saw
    of it, the strongest first: one that fell silent for `stallMs`, as the
    gateway's own watch saw, its attempt given up, `deadline_exceeded`; one
    pi-ai says overflowed the model's context window, `isContextOverflow`,
    `invalid_argument` with the reason `context_overflow`; then, if the
    provider answered with an error, as pi-ai's `onResponse` gives its status
    and headers, by its status, as the providers' own SDKs read it: 401
    `unauthenticated`, 403 `permission_denied`, 402 `resource_exhausted`
    with the reason `quota`, 429 `resource_exhausted`, a passing limit, but
    one pi-ai says is its account's quota or plan, `quota`, 404 `not_found`,
    408 `deadline_exceeded`, 409 and 5xx `unavailable`, any other
    `invalid_argument`, its `x-should-retry`, if it says `true` or `false`,
    saying over its status whether trying again may mend it, and its
    `retry-after-ms` or `retry-after` how long it asked to be left; else,
    for a failure with no status, a connection that failed or dropped, or a
    provider's error mid-stream, pi-ai's own reading of the message it
    flattened the failure to, `isRetryableAssistantError`, the one reading
    of text left, as nothing else of the failure is: `unavailable`, one
    trying again may mend, else `unknown`. Of models the gateway knows
    pi-ai's API and HTTP's, and nothing of any provider's own.
  - **When it is tried again.** An attempt that fails before any of its
    response reaches the caller, with a failure trying again may mend, is
    tried again, the caller told nothing of it but heartbeats, at most
    `retry.retries` times after the first, waiting first as long as the
    provider asked, if that is no longer than `retry.maxDelayMs`, else, if it
    asked no wait, a wait of the gateway's own, `retry.delayMs` doubled each
    time, give or take a tenth, at most `retry.maxDelayMs`; a provider that
    asks a longer one is not asked again. Of an attempt's events, its
    `start` is held until the first of its response, so that an attempt
    that failed sent the caller nothing; once some of a response has been
    sent on, the gateway tries it no more, as the caller holds what it
    would have to throw away. Each attempt holds a lane while it runs and
    has its usage; each retry, and each failure that ends a call, is logged.
  - **What the caller is told.** A call that fails ends with `error`, its
    `failure` a `ModelFailure` (fleet-protocol's wire): `code`, as above,
    or `internal`, the gateway's own failure; `reason`, `quota` or
    `context_overflow`, if it is one; `retry`, whether the caller may try the
    call again, only for a failure trying again may mend some of whose
    response had reached it, never for one the gateway gave up on; and, as
    it has them, `retryAfterMs`, `status`, the provider's `request-id` or
    `x-request-id` as `requestId`, and `attempts`, how many times it asked
    the provider.
  - **The config** says the policy, `retry`, and the silence, `stallMs`,
    each as below by default:

    ```yaml
    retry:
      retries: 5          # times a call is tried again at most, after its first attempt; 0 tries it once
      delayMs: 500        # the gateway's own first wait, doubled each time after
      maxDelayMs: 60000   # the longest wait, the gateway's own and one a provider asks alike
    stallMs: 300000       # how long a response falls silent before it is given up
    ```
- **Usage** (`models/usage.ts`): each attempt's usage as pi-ai reports it,
  its tokens and their cost, with the user, the box, if a box's program
  called, the run if the call named one,
  the provider, the model, which of its call's attempts it was, `attempt`,
  the first 1, and how it ended, pi-ai's stop reason, `stop`, `length`,
  `toolUse`, `error` or `aborted`, an attempt given up as silent among the
  last, a row each of the gateway's database (`models/records.ts`), which
  `Models.Usage` sums.
- **A login's installation id**, which some of pi-ai's logins say, such as
  Sign in with ChatGPT's, is the gateway's own, made once and kept in its
  database (docs/fleet-gateway/index.md#the-database).
- **The fleet SDK's endpoint** (docs/fleet/index.md) is where a pi-ai
  pi-messages client calls the models from a client: `baseUrl`, `apiKey`,
  and a WHATWG `fetch` that reaches the gateway at its address, a socket or
  a TCP port, over the client's own connection.

## Not yet

- A call's caller hears nothing of the attempts the gateway makes for it but
  heartbeats: no event says the gateway is trying again, or why.
- pi-ai flattens a provider's failure to a message, so that what has no
  status, a connection that failed or a provider's error mid-stream, is
  read from that message, by pi-ai's `isRetryableAssistantError`, as
  nothing else of it is left; were pi-ai to keep a failure's status and
  cause, the gateway would read those.

- Budgets: the usage is kept, and nothing limits a user's calls by it.
- A model's description is pi-ai's catalog as the gateway has it; the
  catalogs of pi-ai's dynamic providers are not refreshed.
- A custom provider's `apiKey` is an environment variable's name or the key
  itself; pi's `!command` form, a command's output, is not taken.

## Built on

- pi-ai, `@earendil-works/pi-ai`: its `Models` collections, providers,
  `createProvider`, API implementations, `CredentialStore`, logins and
  refreshes; its `onResponse`, the provider's answer's status and headers,
  and its readings of a failure, `isContextOverflow` and
  `isRetryableAssistantError`; and its pi-messages wire, whose events the
  gateway sends as its own client reads them. fleet-gateway depends on it within its major
  version, `^1.10.0`, not on one version, as on every other package, since
  its providers' models are its catalog: a model pi-ai adds reaches a
  gateway installed or updated after, with no release of fleet-gateway's
  (docs/deploy.md#models).
- The services' registrations, for whether a call's run is of a service the
  caller's user serves (docs/fleet-gateway/services/index.md).
