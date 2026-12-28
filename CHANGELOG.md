# Changelog

All notable changes to `@covia/covia-sdk` are documented here. The format is
based on [Keep a Changelog](https://keepachangelog.com/); this package follows
its own SemVer track (independent of the venue/platform version).

## Unreleased

More of Covia venue 0.13 (#166). Everything here is additive: against older
venues the new fields and events are absent, and `cancelTurn` throws
`UnsupportedVenueFeatureError`.

### Added

- `agents.cancelTurn(agentId, sessionId, { toolCallId, reason })` stops the
  turn an agent is running in one session, or one of its tool calls, without
  suspending the agent. `cancelled: false` means nothing was running.
  `Agent.cancelTurn` and `ChatSession.cancelTurn` do the same.
- `AgentEvent` includes `inference:progress`, whose `content` is the whole
  reply so far (replace the previous text, don't append), and `tool:progress`.
- `cancelled` on `cycle:end`, for a cycle that was stopped.
- `AgentSessionMessage.interrupted`, for a reply that broke off part-way.
- `ErrorCodes.MODEL_NOT_SENT`, `MODEL_NO_RESPONSE` and `MODEL_PROVIDER_ERROR`,
  for a model call that failed.

## 1.33.0

Updates for Covia venue 0.13 (#159, #160). Everything here is additive. Against
older venues, new fields are absent, and the new calls throw
`UnsupportedVenueFeatureError` instead of doing nothing.

### Added

- `JobMetadata.errorCode` and `JobMetadata.info`: a failed job's optional
  machine-readable code and structured facts, beside `error`.
  `JobFailedError.errorCode` / `.info` read them off the job, and
  `GridError.errorCode` / `.info` read them off a failed
  `run(op, input, { direct: true })`.
- `ErrorCodes`: the codes the venue documents: `agent:unknown-session` (a
  session that does not exist, or one the caller is not a party to since
  covia#741), `agent:suspended`, and `model:declined` (`info` is
  `{provider, model, category}`; covia#805).
- `StatusData.venueVersion` (covia#790), `StatusData.timezone` (covia#801) and
  `StatusData.ucanProfile`.
- Session settings: `sessionConfig` on `agents.request` and on
  `agents.chat(agentId, message, sessionId, { sessionConfig })`, for the
  session the call creates, and `agents.updateSession(agentId, sessionId,
  { set, remove })` to change them later. `Agent.updateSession`,
  `agent.chatSession(undefined, { sessionConfig })` and
  `ChatSession.updateSettings` do the same through the `Agent` wrapper.
  `AgentSession.config` reads them back. The settings are `accepts` and the
  model keys (`llmOperation`, `model`, `url`, `apiKey`, `modelOptions`,
  `modelProfile`, `providerOptions`). A venue whose status has no
  `venueVersion` predates them and would ignore `sessionConfig`, so the SDK
  refuses it there.
- User settings: `users.updateConfig({ set, remove })` and
  `users.setConfig(config)` (venue `user:update-config` / `user:set-config`).
  The only setting so far is `timezone`, the zone a user's agents are told
  today's date in. `UserInfo.config` reads it back.
- `UnsupportedVenueFeatureError` takes an optional message.

## 1.32.0

### Added

- `assets.listMine({ expand: 'metadata' })` returns each of the caller's own
  assets with its metadata (`ExpandedMyAssetList`), so a caller can tell a
  content artifact from a reference without reading each one. Needs covia
  0.13 (covia#796); older venues ignore it and return summaries only.
- `AssetSummary.ref`: the asset's full address, `<caller DID>/a/<hash>`, which
  the venue already returned. Pass it, not the bare `id`, to `get()` or
  `getContent()`.

## 1.31.0

### Fixed

- `run(op, input, { private: true })` and `setPrivate(true)` work again
  (#150). They posted `private: true` to `/api/v1/invoke`, which venues from
  0.12 reject with 400 ("invoke always creates a durable Job"). They now call
  `POST /api/v1/run`. A failed private run throws the venue's `GridError` (400
  for the operation's own failure) instead of `JobFailedError`, since `/run`
  answers with no job record.

### Added

- `InvokeOptions.direct`: `run(op, input, { direct: true })` calls
  `POST /api/v1/run` and returns the operation's answer, including the
  fields it declares in `secretFields`, such as the bearer from
  `v/ops/mcp/create-token` or `v/ops/token/create`. Plain `run()` still
  reads the result from the job record, where those fields show as `"HIDDEN"`.

## 1.30.0

Updates for Covia venue 0.12 (#139).

### Changed

- `jobs.cancel`, `jobs.pause` and `jobs.resume` return a `JobControlAck`
  (`{id, accepted}`), typed as what the venue answers. Venues from 0.12
  acknowledge a control without the job's record, which needs `job/read`
  where the control needs `job/manage`. Read the job with `jobs.get` for its
  status.
- CI's integration suite runs against venue 0.12.0.
- Session ids from `listSessions()` and `getSession()` are `0x` hex, the form
  `chat()` and `request()` return a `sessionId` in from 0.12, so they compare
  equal again. They were bare hex.

### Added

- `AgentCreateInput.config.acceptTasks`. On venues from 0.12 an agent takes
  `request` only when its config sets `acceptTasks: true`; otherwise every
  request fails ("does not take tasks"). The README's agents example sets it.

### Fixed

- `Job.cancel()`, `pause()` and `resume()` read the job again after the
  control, so `metadata.status`, `isFinished`, `isPaused` and `output` reflect
  it. On 0.12 they stored the acknowledgement as the job's metadata, leaving
  `status` undefined until `refresh()`.
- Docs name the grants 0.12 checks: listing jobs needs `job/read` on `j/`
  (1.29.0 said `crud/read`), controls `job/manage`, `sendMessage`
  `job/message`, and `users.delete` `admin/user/delete` (was `user/delete`).
  `jobs.history()` notes that its rows leave out `caller` when it is the
  account itself, which `jobs.get()` names in full.

## 1.29.0

Updates for Covia venue 0.11 (#133).

### Changed

- `workspace.list()` with no path, or an empty one, is refused before any
  request instead of listing `/`. Venues from 0.11 refuse to list the root,
  naming the namespaces to use instead. `skills.list('/')` reaches the same
  check. Pass a path that starts at a namespace, such as `w` or `g`.

### Added

- `AgentCap` and `AgentCaps` (`"unrestricted"` or a list of `{with, can}`)
  type an agent's `caps`, now typed on `AgentCreateInput.config`. On venues
  from 0.11 an agent created without `caps`, or given `caps: null`, has no
  authority for its tool calls. The README example sets
  `caps: "unrestricted"`.
- `AgentInfoResult.controller`: the principal whose authority the agent acts
  with.

### Fixed

- Ids read from slice keys accept either form. Venue 0.11 writes a key as
  `0x` hex (0.10 wrote it bare) while `agent:chat` and `agent:request` still
  return a `sessionId` bare. Session records (`listSessions`, `getSession`)
  now carry a bare `id`, so it matches the `sessionId` a chat returns, and job
  history no longer builds `0x0x…` for a record with no `id` (#134).
- `jobs.get`, `cancel`, `pause`, `resume`, `delete`, `sendMessage` and
  `stream` report a malformed job id's 400 as `JobNotFoundError`. `stream` now
  maps a 404 too. `agents.getSession` reports a non-hex session id's 400 as
  `AgentSessionNotFoundError`. A 400 counts as not found only when the id is
  not hex.
- Slash trimming no longer uses backtracking regexes (CodeQL
  `js/polynomial-redos`, #131).

### Documented

- `jobs.sendMessage` to a job that takes no messages answers 409 on venues from
  0.11 (earlier venues dropped the message), surfaced as a `GridError`.
- `jobs.list` and `agents.list` need `crud/read` on the caller's `j/` or `g/`
  on venues from 0.11. A restricted token without it gets a 403 `GridError`.

### Internal

- CI integration tests run against venue 0.11.0 (was 0.9.10).
- GitHub Actions bumped (#132).

## 1.28.0

### Added

- `agents.request` / `agent.request` take an options object as their third
  argument: `{ wait, sessionId, responseSchema, strict, outputPath, loads }`
  (#124). Everything but `wait` is sent to the venue's `agent:request` under
  the same name, and omitted options are not sent. The positional `wait` form
  still works. Snapshots now carry `agentId`, and `sessionId` when one was
  given. The venue's `timeout` input is deliberately not exposed: it only
  applies on the venue's synchronous run path, while the SDK invokes through
  `/api/v1/invoke` and applies `wait` itself.
- `agents.compactSession(agentId, sessionId, summary)` and
  `agents.reloadContext(agentId, sessionId)`, with typed
  `AgentCompactSessionResult` / `AgentReloadContextResult`; also on `Agent`
  (`compactSession`, `reloadContext`) and `ChatSession` (`compact`,
  `reloadContext`) (#125). Both act on idle sessions. Compaction keeps the
  replaced history, so `conversation` / `transcript()` still show every turn.
- `didWebToUrl(did, { scheme? })` and `urlToDidWeb(url)` convert between a
  `did:web` DID and its base URL per the W3C did:web rules (port as `%3A`,
  path segments as `:`), matching the Python SDK's `did_web_to_url` /
  `url_to_did_web` (#126).

### Fixed

- The `users.delete` doc comment said a caller without `user/delete` authority
  gets an HTTP 403. The venue actually fails the Job, so the refusal surfaces as
  a `JobFailedError` ("Venue administration denied: requires user/delete …").
  Self-deletion is refused the same way. The behaviour is unchanged; only the
  documentation was wrong. Now covered by an integration test against venue
  0.9.10 (#85).

### Internal

- CI integration tests run against venue 0.9.10 (was 0.9.8).

## 1.27.0

### Added

- `users.delete(did, ucans?)` deletes a venue account through
  `v/ops/user/delete` and returns a typed `UserDeleteResult`
  (`{did, deletedAt, deletedBy}`); repeating it returns the original record
  (#85, covia#536). It needs venue-issued `user/delete` authority on
  `<venueDID>/users`, even for the caller's own account, so it is not user
  self-service; without that authority the venue's 403 propagates. Deletion is
  logical: the DID can be admitted again as a new, empty account, its old
  managed keys stay revoked, and backups or external copies are not erased.
  Needs venue 0.9.9 or later.

## 1.26.0

### Removed

- **Breaking:** `relayDelegation`, `relayDelegationWith` and `VENUE_RELAY`.
  Venues no longer authenticate as themselves on a caller's behalf, so they
  refuse these tokens.
  To act at another venue, present your own identity token audienced to it, with
  `authenticateAs: "caller"` and grants.

### Fixed

- `agents.request(id, input, false)` returned only after the agent finished,
  because `wait` went to the venue, which has no such input. `false` now returns
  an `{id, status}` snapshot of the task Job at once; a number waits up to that
  many ms and returns the result if the task finished, otherwise the snapshot;
  `true` or omitted still blocks for the result (#112).
- Session transcripts (`AgentSession.conversation`, `agent.transcript()`) now
  match the venue's own history reader on edge cases (#107):
  - A legacy session compacted more than 32 times no longer silently loses its
    oldest turns; the 32-level nesting cap is gone.
  - Data the venue rejects now throws instead of yielding a different
    transcript: overlapping summary `historyRange` coverage, a non-map frame,
    a `conversation` or segment `items` that is not a vector, and
    `historyRange` in a legacy frame.

  Versioned frame history (`historyVersion: 1`, `history`, `contextStart`) has
  been read since 1.24.1. Embedders upgrading a venue that migrates sessions to
  it need at least that version; this release is recommended. Read turns
  through `conversation` / `transcript()` rather than raw `frames[].conversation`,
  which migrated frames no longer have.

### Changed

- The README is now a landing page (install, quick start, one example per
  area) after the Python SDK's; the per-method reference lives in the doc
  comments on the exported classes (#114, #116).

### Internal

- Dev dependency bumps (#115).

## 1.25.0

### Added

- `A2AMessage.contextId` and a `contextId` option on `a2a.send()`, so a follow-up
  after a finished Task starts a new Task in the same conversation. A finished
  Task can't be continued with `taskId`: the remote agent rejects it (#108, #109).

### Internal

- Build with `tsup` 9 (#98).
- Dev dependencies (lockfile only): `dotenv` 18.0.8, `eslint` 10.13.0,
  `ts-jest` 29.4.15 and `typescript-eslint`; `web-did-resolver` 3.2.0 resolved
  in the lockfile (#104).
- Pinned actions: `github/codeql-action` v4.39.1 (#99).

## 1.24.2

### Fixed

- Align agent create, fork and delete result types with current venue responses.
  Creation no longer requires legacy flags; physical removal needs no status.
- Remove unsupported overwrite options from agent creation and forking. Use
  update to preserve an existing agent and its history.
- Add live coverage of create, fork, terminate and physical removal.

## 1.24.0

No changes to the public API.

### Internal

- Dev dependencies (lockfile only): `@types/node` 24.19.2, `dotenv` 18.0.7 and
  `typescript-eslint` (#93).
- Pinned actions: `actions/setup-node` v7.1.0 and `github/codeql-action`
  v4.38.3 (#94).

## 1.23.0

### Added

- **`awaiting` on agent info and list entries** (covia#557, frontend#364, #90).
  `agents.info()` and `agents.list()` entries now carry
  `awaiting?: AgentAwaiting` (`{input, auth}`): how many of the agent's
  pending jobs are in `INPUT_REQUIRED` / `AUTH_REQUIRED`. The counts are
  separate from the lifecycle `status`, so a `SLEEPING` agent can be waiting
  on a person. Venues before covia#557 omit the field; treat it as unknown.

## 1.22.0

### Added

- **`access.publicCaps` on `StatusData`** (covia#562, frontend#220). The
  venue's `/status` now reports what signed-out callers may do:
  `'disabled' | 'read-only' | 'unrestricted' | 'custom'`. Only the class is
  reported, so `custom` does not imply any particular write. The `access`
  shape is now the exported `StatusAccess` interface, and the classes are the
  `PublicCaps` type. Venues before covia#562 omit the field; treat it as
  unknown.

### Internal

- The `venueStatus` integration test checks that `access.publicCaps`, when
  present, is one of the four classes (covia-sdk#86).

## 1.21.1

### Changed

- **DID resolution: `did-resolver` 6 and `web-did-resolver` 3** (covia-sdk#82).
  `web-did-resolver` 3 is stricter: it rejects a DID document whose `id` is
  not the requested DID. `Grid.connect('did:web:<host>')` therefore fails with
  `Invalid DID document` against a venue whose `/.well-known/did.json` uses its
  `did:key` as `id`. That happens when the venue has no public `hostname`
  configured. Connecting by URL is unaffected, and so are venues with a public
  `hostname`, which present `did:web:<host>` (all hosted Covia venues do).
- **Runtime dependency updates** (covia-sdk#81): `@noble/ed25519` 3.2.0 and
  `@noble/hashes` 2.4.0. Their `package.json` ranges are unchanged.

### Internal

- Dev tooling: jest 30.5, ts-jest, eslint, typescript-eslint, `@types/node`
  and dotenv 18 (#79, #81). `@parcel/watcher`'s install script is declined in
  `pnpm-workspace.yaml`. GitHub Actions bumped (#76).

## 1.21.0

### Added

- **`kind` filter on the catalog listing** (covia-sdk#73). `AssetManager.list`
  and `Venue.listAssets` take `CatalogListOptions`, which adds
  `kind?: 'operation' | 'data'` and forwards it to `GET /api/v1/assets?kind=`
  (covia#530). The venue filters before paging, so `offset` counts filtered
  entries and `total` is the filtered size. A page that only wants artifacts no
  longer downloads every operation definition first (frontend#420: 1.70 MB to
  394 KB on venue-3). Venues older than covia#530 ignore `kind` and return the
  whole catalog, so callers that depend on the split should still check each
  item. `listMine` is unchanged.

## 1.20.0

### Added

- **Signer-based Ed25519 signing, including WebCrypto non-extractable keys**
  (covia-sdk#68). Every signing path took the private key as raw bytes, so a
  browser app had to keep it readable — in practice as hex in `localStorage`,
  where any script in the page could take it. An `Ed25519Signer` now abstracts
  the key: `rawKeySigner(privateKey)` wraps today's path, and
  `webCryptoSigner(keyPair)` wraps a WebCrypto `CryptoKeyPair` whose private
  key can be **non-extractable** — it signs, but can never be read back as
  bytes, and persists in IndexedDB as a structured-cloneable `CryptoKey`.
  - `Ed25519Auth.fromSigner(signer)` authenticates with a signer;
    `mintIdentityToken()` is the async counterpart of `identityToken()` and
    works for both kinds of instance.
  - `createUCANJWTWith`, `grantWith` and `relayDelegationWith` mint UCANs
    through a signer.
  - `generateNonExtractableKeyPair()`, `importNonExtractableKey(privateKey)`
    (one-time migration of an existing key; the DID is unchanged) and
    `isWebCryptoEd25519Supported()` for the fallback path.

  Ed25519 is deterministic, so a token signed through WebCrypto is
  byte-for-byte the token the raw-key path produces for the same key and
  time — verified in the unit tests, and against a live venue in the
  integration suite (authentication, bad-signature rejection, UCAN verify).

### Changed

- **`Auth.apply()` may return a promise.** Its return type widened from `void`
  to `void | Promise<void>` so signer-backed auth can sign asynchronously; the
  SDK transport awaits it before every request. Existing `Auth` subclasses and
  raw-key `Ed25519Auth` are unaffected — raw-key `apply()` is still
  synchronous. Code that calls `auth.apply(headers)` **directly** must now
  `await` it (TypeScript's `no-floating-promises` flags the call sites).
  `Ed25519Auth.identityToken()` throws on a signer-backed instance, pointing
  at `mintIdentityToken()`.

## 1.19.1

### Fixed

- **`Venue.connect('did:web:…')` could never succeed** (covia-sdk#62). The
  did:web branch pinned the *did:web string itself* as the expected identity,
  then compared it to the DID the venue reports at `/api/v1/status` — which
  covia#167 made the canonical `did:key`. Two different kinds of name, so the
  comparison never matched: connecting by did:web resolved the right endpoint
  and then rejected the venue for having exactly the identity it is supposed
  to have, with a `VenueIdentityChangedError` that reads like a security
  incident rather than an unsupported input.

  The pin now verifies what it was always meant to: the venue's reported
  `did:key` against the key its domain-controlled DID document vouches for —
  `alsoKnownAs` (the document's explicit statement of identity) first, a
  `verificationMethod`'s `publicKeyMultibase` as fallback. A document naming
  no key leaves nothing to pin, and connecting proceeds on the authority of
  the https-fetched document that chose the endpoint in the first place. A
  venue whose key the document does *not* vouch for is still refused, and the
  error now names the key that was expected.

  `venue.venueId` after a did:web connect is the canonical `did:key` — the
  same value a URL connect to the same venue yields.

## 1.19.0

### Added

- **`venue.mcp`** — a first-class MCP client for the venue's native `/mcp`
  endpoint (covia-sdk#23). The SDK stopped at `mcpDiscovery()`, so every
  consumer hand-rolled JSON-RPC against `/mcp` — untyped, unauthenticated, and
  assuming a JSON response despite advertising SSE. `listTools()` /
  `listAllTools()` read the native endpoint and stay **job-free**: tool
  discovery is display, and display must not persist a job per page
  (covia#177). `callTool()` returns the MCP result directly;
  `callToolTracked()` goes through `v/ops/mcp/tools-call` and returns the
  `Job`, so a run can be streamed, inspected and linked — the same bridge
  reaches a third-party MCP server when `server` names one. `request()` is the
  escape hatch for unwrapped methods. Request ids are minted and correlated
  internally, the venue auth provider is applied with the venue DID as
  audience, both `application/json` and `text/event-stream` responses are
  handled through the existing `parseSSEStream`, and a JSON-RPC error becomes a
  typed `MCPError` carrying its `code` and `data` — it arrives inside a 200,
  so it would otherwise read as success. A tool that ran and failed still
  returns normally with `isError: true`: that is a reportable tool failure, not
  a transport fault.
- **`WorkspaceManager.listFields()`** — field projection on `values/list`
  (covia-sdk#12, venue covia#191). Lists a node's children *and* reads named
  subpaths of each in one round trip, curing the list-then-read-each N+1 that
  every collection view otherwise pays per page. Each field keeps `values/read`
  semantics verbatim, because server-side that is exactly what it is: stored
  null is present, absent is `{exists:false}`, oversize withholds `value` and
  sets `truncated`. The 16-field cap is enforced client-side, where it can be
  named, rather than returning as an opaque 400. A venue predating projection
  ignores the unknown `fields` param and answers a plain list — that, not a
  version check, is the probe (covia-sdk#36 showed an embedded venue can report
  its host's version), after which the SDK falls back to `list` plus bounded
  per-field reads and returns the identical shape.

### Fixed

- **The persistent metadata store is keyed on the portable ref**
  (covia-sdk#47). `AssetManager.get()` documented a bare hash as "cached once
  on any venue, valid on every venue", and the cross-session store was keyed on
  that claim. The venue never behaved that way: covia#502 confirmed that a bare
  hash and `a/<hash>` are caller-relative — they name the asset in the
  *requesting caller's* own `a/` namespace, and Covia has no global lookup by
  hash. Keyed that way, an entry written under one identity could be served to
  another, from a store designed to outlive the auth that filled it. Only the
  fully qualified `<ownerDID>/a/<hash>` form is admitted now; caller-relative
  refs keep the venue-local memory cache. A `<did>/a/<hash>` key cannot collide
  with the bare hex written before, so pre-existing entries are unreachable and
  `clearPersistentCache()` still sweeps them.

## 1.18.0

### Added

- **`JobManager.history()`** — a paginated job history returning `JobMetadata`
  (covia-sdk#21). `list()` answers "which jobs exist" as an unpaginated array of
  ids; a history view needs a bounded window of *records*, newest-first, and an
  authoritative total to page against. `history({offset, limit, order})` returns
  a `JobHistoryPage`, reading the job index through the job-free Values surface
  so each row arrives with its metadata attached — listing ids and then fetching
  each one is an N+1 fan-out per page, and paging history must not write a job
  record per page (covia#177). Job ids are timestamp-prefixed, so newest-first
  is a window taken from the end of the index and the ordering holds across
  pages. The total is read before a `desc` window can be placed, so the page
  self-corrects once against the count the slice itself reports. An oversize
  response is met by halving the chunk and finally skipping a single fat record,
  degrading a window by a row instead of failing the read.
- **`WorkspaceManager.scoped()`** — job-free reads of the `t/`, `n/` and `c/`
  scratch shorthands (covia-sdk#17). `workspace.read('t/snapshot')` could never
  work: a GET carries no execution context, so the venue cannot know which job
  the shorthand means, and routing the read through an operation would mint a
  Job for a read. `workspace.scoped({agent, task?, session?})` binds the missing
  context and returns a `ScopedWorkspace` covering every job-free verb. The
  selectors go to the venue (covia#230), which expands them *before* the
  capability check, so authorisation applies to the same canonical resource that
  is read and a caller cannot substitute a sibling or foreign agent's scratch.
  Each namespace consumes different selectors and the venue rejects the ones it
  does not use, so a handle carrying all three sends only what the path needs.
  A venue predating covia#230 rejects the shorthand distinctively, which latches
  client-side expansion; any other error propagates, so a capability failure
  never silently downgrades a connection.
- **`AgentSession.conversation`** and **`Agent.transcript()`** — the typed
  session transcript (covia-sdk#22). Session discovery already shipped, but
  `AgentSession.frames` was `unknown[]`, so every consumer had to know the
  storage layout to render a conversation. `conversation` carries the assembled
  transcript as `AgentSessionMessage[]`, moving three pieces of layout knowledge
  into the SDK: turns live under each frame's `conversation`, flattened in frame
  order; an entry there may be a compacted segment rather than a turn, which
  archives the exact turns it replaced — those are expanded back in, so
  compaction stays invisible to a history view and no history is lost; and
  segments nest, so the expansion recurses. Entries that are neither are
  skipped rather than surfaced as a turn with no role, so a newer venue shape
  cannot render as a blank message. `providerState` is deliberately not typed:
  it is opaque and is omitted from retrospective session projections.
- **`AgentSessionListOptions.order`** — `listSessions()` can now page
  newest-first, windowed from the end of the index the same way job history is
  (session ids are timestamp-prefixed too). It stays `asc` by default: the
  method already shipped, and silently re-ordering an existing caller's pages
  would be a worse surprise than an explicit opt-in.

### Note for implementors

`AgentSession` gained `conversation` as a non-optional field. This is additive
for anyone *reading* a session — the SDK populates it — and only matters if you
construct an `AgentSession` literal yourself, which the type was never intended
for.

## 1.17.0

### Changed

- **`JobMetadata` job-record fields.** `op` is now typed: it is the operation
  reference that was actually invoked, verbatim — a venue path
  (`v/ops/json/merge`), a caller-namespace path (`o/my-tool`), a DID URL, or a
  bare hash when the caller pinned a definition explicitly (covia#499, ships in
  venue 0.9.9). An inline definition falls back to its own metadata hash, and
  records written before 0.9.9 always carry the resolved hash, so readers must
  accept both forms. A path is a mutable binding: re-invoking `op` runs the
  definition at that path now, not necessarily the one that ran — invoke by
  hash when the record must pin what executed.
- **Removed `JobMetadata.operation`.** The venue has never emitted a field with
  that name, so the property was `undefined` on every job (covia-sdk#54, which
  covia-ai/frontend#322 tripped over). Read `op` instead.

### Added

- **`JobMetadata.parent`** — the id of the nearest *recorded* job inside whose
  execution this job was dispatched; absent on top-level jobs (covia#500).
  Transient wrappers never appear in a record, so a recorded grandchild
  dispatched through a transient layer links straight to its recorded ancestor.
  Only the up-link is stored: no `root`, no children list, no children query.
  Reconstruct a tree by tracing `parent` across the jobs you hold. Links are
  venue- and user-local — a job run on another venue through the grid adapter
  carries none.

## 1.16.0

### Fixed

- **`AssetManager.getContent()` / `Asset.getContentURL()`** now use the
  venue's canonical any-ref content route (`GET /api/v1/content/{ref}`,
  covia#368) instead of the hash-only legacy `GET /api/v1/assets/{id}/content`
  — an asset resolved by a mutable path (`w/…`, `o/…`) or a DID-qualified URL
  can now have its content read, not just its metadata. `putContent()`
  is unchanged: CAS upload stays on the hash-form route. Note the venue's
  actual route is `/api/v1/content/{ref}` (top-level, not nested under
  `/assets/`) — `assets/content/{ref}` was deliberately avoided venue-side to
  keep `content/...` addressable as its own asset path (covia-sdk#29).

## 1.15.0

### Added

- **`A2AManager`** (`venue.a2a`) — typed manager for the A2A "bring your own
  agent" ops (covia-sdk#43): `importAgent(input)` registers a remote A2A
  endpoint or another Covia agent as an immutable agent Asset with a mutable
  `w/a2a/agents/<name>` binding, waiting for the result; `send(agent,
  message, options?)` tasks it, returning the raw `Job` (not auto-resolved —
  the local Job mirrors the remote Task's lifecycle, including pause states
  a caller continues via `job.sendMessage()`). New types `A2AImportAgentInput`,
  `A2AImportAgentResult`, `A2AMessage`, `A2APart`, `A2ATask`, `A2AAuthRef`.

## 1.14.0

### Added

- `AgentManager.events(agentId, options)` / `Agent.events(options)` —
  job-free streaming of an agent's run-loop events (run/cycle boundaries,
  inferences, tool calls, status changes) from the venue's live tap
  (`GET /api/v1/agents/{id}/sse`, covia#394, venue ≥ 0.9.7). Narrow to one
  session with `sessionId`, omit owner-only tool input/result and
  appended-turn detail with `detail: false`, and abort with `signal`. Throws
  `UnsupportedVenueFeatureError` on venues without the route. New discriminated
  union `AgentEvent` (`AgentRunStartEvent`, `AgentRunEndEvent`,
  `AgentCycleStartEvent`, `AgentCycleEndEvent`, `AgentInferenceStartEvent`,
  `AgentInferenceEndEvent`, `AgentToolStartEvent`, `AgentToolResultEvent`,
  `AgentStatusEvent`) plus the shared `AgentEventEnvelope`.

### Fixed

- `JobManager.stream(jobId, options)` / `Job.stream(options)` now accept an
  `options.signal: AbortSignal` and, together with `parseSSEStream`, actually
  cancel the underlying stream reader — not just release its lock — both
  when `signal` fires and when a consumer exits a `for await` loop early.
  Previously the HTTP connection was left open until the runtime reclaimed
  it on its own schedule.

## 1.13.0

### Added

- `UserManager` (`Venue.users`) — job-free `list()`, `info(did)`, and
  `listAuthenticators(did)`, wrapping the venue's `GET /api/v1/users`, `GET
  /api/v1/users/{did}`, and `GET /api/v1/users/{did}/authentications`.
  `revokeAuthenticator(key, did?, ucans?)` wraps the corresponding write
  route; a revoked authenticator is kept as a status-transitioned tombstone,
  never deleted. `Venue.status()`'s result now surfaces
  `access.userAutoCreate` / `access.public` so callers can state the venue's
  admission policy truthfully. New types: `UserSummary`, `UserListResult`,
  `UserInfo`, `AuthenticationKeyEntry`, `AuthenticationKeysResult`,
  `AuthenticatorRevokeResult`.

## 1.12.0

### Added

- `DLFSManager` (`Venue.dlfs`) — job-free `listDrives()` and `list(drive,
  path?)`, wrapping the venue's `GET /api/v1/dlfs/drives` and `GET
  /api/v1/dlfs/list`, plus `getContent(drive, path)` for streamed file
  content over the existing `GET /api/v1/content/dlfs/<drive>/<path>`
  route. Throws `UnsupportedVenueFeatureError` on venues that don't serve
  these routes yet. New types: `DLFSEntry`, `DLFSDrivesResult`,
  `DLFSListResult`.

## 1.11.0

### Added

- `AssetManager.list(options)` / `Venue.listAssets(options)` accept
  `expand: 'metadata'`, matching the venue's `GET /api/v1/assets?expand=
  metadata`. Returns `ExpandedAssetList` (`AssetListItem[]` items —
  `{id, metadata}`) instead of bare id strings, sparing callers a per-id
  metadata hydration pass. The default call (no `expand`) is unchanged.

## 1.10.1

### Fixed

- `SkillManager.list(path)` no longer fails the entire listing when one
  entry can't be resolved (e.g. a legacy bare-string alias the plain assets
  endpoint can't follow) — that entry is now skipped, and every other skill
  at the location is still returned.

## 1.10.0

### Added

- `AssetManager.listMine(options)` — job-free listing of the authenticated
  caller's own assets (the per-user `a/` namespace populated by `store`/
  `pin`), via `GET /api/v1/assets?scope=own`. Returns `MyAssetList`
  (`AssetSummary[]` items with `name`/`type`/`description`), distinct from the
  venue-wide catalog `list()` reads.

## 1.9.1

### Added

- **`Ed25519Auth.identityToken(audience?, lifetimeSeconds?)`** — mint and
  return the bearer-usable identity JWT that `apply()` attaches to requests,
  for presenting the identity outside the SDK (CLI tools, curl, another
  client). Same audience rules as `apply()`: the `aud` claim is required and
  binds the token to one venue.

## 1.9.0

### Security

- **Connect no longer sends credentials to unverified hosts.** The connect-time
  status probe is anonymous again (as in 1.8.0): candidate hosts (typo'd DNS,
  http fallback) receive no `Authorization` header of any kind. The first
  authenticated request is made by the returned venue, with the token audience
  bound to the DID pinned at validation.
- **`Ed25519Auth` refuses to mint an unbound token.** A JWT without an `aud`
  claim is replayable at any venue that accepts the caller's DID; `apply()` now
  throws if no venue audience is known. Connect via `Grid.connect()` /
  `Venue.connect()` (which pins the venue DID), or pin `auth.audience`
  explicitly for hand-constructed venues.
- **A URL connect can no longer claim a DID's cache slot.** `Grid` registers a
  venue's reported DID as a cache alias only when the caller connected by that
  DID (resolved and identity-asserted); a URL connect's self-reported DID is
  trust-on-first-use and no longer aliases, so a later connect by DID always
  performs full resolution and identity checking.

### Added

- **Asset-based skill access** — `venue.skills.list(path)` returns the ordinary
  asset objects at one collection location and `venue.skills.get(path)` returns
  the ordinary asset at one exact path. Discovery and interpretation remain
  application concerns.
- **Structured user memory** — `venue.memory.list` reads `w/memory` job-free;
  `remember`, `update` and `forget` retain the venue's audited operation path.
- **Agent session reads** — paginated `listSessions` and exact `getSession` methods
  on both `AgentManager` and bound `Agent` handles, backed by job-free workspace
  reads of `g/<agent>/sessions`.

### Changed

- Read methods no longer silently invoke operations when a job-free endpoint
  is unavailable. They now throw `UnsupportedVenueFeatureError`; callers that
  intend to create a persisted job can invoke the corresponding operation
  explicitly.
- Simplified memory results: `memory.list()` now returns `MemoryEntry[]`
  directly, entries have required text without a duplicate raw value, and all
  mutations return the same validated `{ number, count }` shape.
- Simplified agent sessions to `AgentSession` and `AgentSessionPage`: pages use
  the common `items`/`total`/`offset`/`limit` vocabulary, exact lookup is
  `getSession()`, and the duplicate raw venue value is no longer exposed.
- `jobs.list()` now follows the venue's page envelope until all job IDs have
  been read and validates malformed responses instead of silently returning a
  partial or empty list.
- Private jobs are now selected per `operations.run(..., { private: true })`;
  the mutable connection-wide `venue.setPrivate()` switch remains available
  for compatibility but is deprecated.
- Grid connections are now cached per `(venue, auth)` with in-flight request
  deduplication, canonical URL/DID aliases, and failed/closed-handle eviction;
  closing one Venue no longer clears other venues' in-memory asset caches.
- Centralised venue API transport so status, operation discovery, assets, jobs,
  agents, workspace and secrets consistently carry venue-bound authentication;
  plain-text HTTP failures are now preserved in typed errors.
- Removed deployment-specific venue hostnames, a hard-coded asset hash, and a
  duplicated package-version claim from examples and contributor guidance.
  Runnable examples now require an explicit venue environment override, while
  illustrative snippets and URL parser tests use RFC-reserved fixtures.
- Made npm publishing stable-only: prerelease versions and unexpected dist-tags
  fail before publication, stable releases always use `latest`, and release
  candidates are distributed as `pnpm pack` tarballs rather than persistent
  registry aliases.
- `assets.clearCache()` now clears only the in-memory cache; purging a
  configured persistent metadata store is the new, explicit
  `assets.clearPersistentCache()`. `venue.close()` accordingly no longer wipes
  the persistent store — entries are content-addressed and immutable, so they
  remain valid across sessions. Call `clearPersistentCache()` at sign-out if
  the store must be emptied.
- Reads that exceed the venue's single-read cap are no longer misreported:
  a truncated `getSession` read assembles the session from per-field reads and
  a truncated `memory.list` pages entries through `slice`, instead of
  reporting "session not found" / an empty memory list.
- Requests without a body no longer send a default `Content-Type` header, so
  browser GETs stay simple CORS requests (no per-call preflight).
- `Ed25519Auth.fromHex` / `hexToPrivateKey` now validate the stored key
  (exactly 64 hex chars, optional `0x` prefix) instead of silently deriving a
  different identity from corrupted input.

## 1.8.0

Compatibility with Covia venue 0.9.0.

### Changed

- **UCAN minting emits the Convex UCAN JWT profile** — `ucv` claim and
  always-present `prf`; `exp` is always present and may be `null` for a
  non-expiring token. Required by venues on Convex 0.8.11+ (#25)

## 1.7.2

Compatibility with Covia venue 0.6.0.

### Fixed

- **`jobs.list()` accepts the 0.6.0 paged envelope** — venue 0.6.0 serves
  `GET /api/v1/jobs` as `{items, total, offset, limit}` (covia #229) instead of
  a flat id array; `list()` now handles both, so one SDK spans the upgrade.
  Every other 0.6.0 surface is already covered: enriched agent listings (#233)
  normalise to objects, `status.stats` carries the new job counts, and skills
  are ordinary assets read through `assets.get()` — no special handling.

## 1.7.1

Job-hygiene and shape-consistency fixes. Reads never mint venue jobs on any
venue ≥ 0.3, in every case previously left to a fallback heuristic.

### Fixed

- **Rootless `workspace.list()` no longer mints a Job** (#16) — an
  empty/undefined path normalises to `"/"` and stays on the job-free
  `GET /api/v1/values/list` (the venue serves the root there); previously
  every root listing ran the invoke-based `covia:list` and persisted a job.
- **Agents 404 latch** — `GET /api/v1/agents/{id}` 404s for a *missing agent*,
  not just a missing route, but any 404 permanently downgraded all later
  `agents.list()`/`info()` calls to the job-minting invoke path (a 3-second
  polling UI produced ~1k persisted jobs/hour after one transient bad agent
  id). Only the bare list route or the distinctive unmapped-endpoint body now
  latches the fallback; per-resource 404s propagate as `NotFoundError`.
- **Agent list entry shape** — the job-free GET returns bare agent-id strings
  while `agent:list` returns `{agentId, status, tasks}` objects; `list()` now
  normalises strings to `{agentId}` so consumers always receive objects
  (`status`/`tasks` are typed optional; venue-side parity tracked in
  covia-ai/covia#233).

### Added

- **Persistent content-addressed asset metadata cache** — an asset id is the
  Convex value hash of its metadata, so id → metadata is immutable;
  `AssetManager` now backs its in-memory cache with a pluggable persistent
  store (localStorage by default in browsers, `setAssetMetadataStore()` for
  custom/Node stores), keyed by normalised bare hash across all ref forms.
  Admission is trust-based until a TS CVM encoder enables hash verification
  (#18, Convex-Dev/convex.ts#1).

## 1.7.0

Job-free adapter and agent reads, 429 backpressure handling with typed
`RateLimitError`, client-side UCAN minting (`grant` / `identityToken` /
`relayDelegation`), `ucan.verify` diagnostic, and connection-level
private-jobs mode via `venue.setPrivate(true)` (covia #192). Targets Covia
venue 0.4.0.

## 1.6.0

First stable release targeting the covia 0.3.0 venue. Several items are
**breaking** — see below. Validated against the released 0.3.0 fleet (job-free
`/api/v1/values/*` reads confirmed live).

### Added

- **`BasicAuth(username, password)`** — HTTP Basic auth provider
  (`Authorization: Basic <base64(username:password)>`, UTF-8), matching the
  Python SDK.
- **Job-free workspace reads** — `venue.workspace` read/list/slice/inspect now
  route through the venue's `GET /api/v1/values/*` API (no Job persisted), with
  new `count` and `aggregate` operations.
- **Pre-0.3 venue fallback** — workspace reads against a venue without the
  `/values` routes transparently fall back to the invoke path (a 404 there can
  only mean the route is missing; an absent path is `200 {exists:false}`). The
  venue is remembered as pre-0.3 after the first probe, so old venues don't pay
  a failed GET per read. Venue-version accommodation lives in the SDK, not in
  application code.
- **`venue.lastKnownStatus`** — `Venue.connect` stashes the `/api/v1/status`
  payload it already fetches (and `status()` refreshes it), so managers can use
  it as a capability hint: a status without a `version` field identifies a
  pre-0.3 venue and workspace reads skip the GET probe entirely. The probe
  remains the authority when no status has been seen (direct construction,
  auth-gated venues).
- **`ucans` threading + DID/path helpers** — managers accept `ucans` for
  capability-gated cross-DID access; `src/did.ts` exposes `Namespace`,
  `isDid`, `didUrl`, `parseDidUrl`, `assetHash`, etc. for building/parsing
  `<DID>/<namespace>/<path>` lattice addresses.

### Changed

- **`KeyPairAuth` renamed to `Ed25519Auth`** (cross-SDK consistency with
  Python). `KeyPairAuth` remains as a deprecated value+type alias, so existing
  `new KeyPairAuth(...)` / `KeyPairAuth.generate()` / `.fromHex()` keep working.
- **`AgentManager.query()` removed — use `info()`.** `info(agentId)` returns
  the venue's lightweight `AgentInfoResult` summary. **Breaking.**
- **`AgentCard` type corrected to the A2A v1.0 wire shape.** The old fields
  (`agentProvider`/`agentCapabilities`/`agentSkills`/`agentInterfaces`/
  `securityScheme`) never matched what the venue serves; replaced with `name`,
  `description`, `version`, `provider`, `capabilities`, `defaultInputModes`,
  `defaultOutputModes`, `skills`, `supportedInterfaces`, `preferredTransport`.
  Verified against a live venue card. **Breaking.**
- **Secret storage unified on `set()`** — `secrets.put()` removed; `set`
  returns a typed result. Workspace result types now target the 0.3.0 venue
  (dropped pre-0.3.0 straddle fields; added the #147 mutation-outcome fields).
  **Breaking.**
- **JWT `aud` bound to the venue's DID**, resolved from the venue's reported
  identity and reused across venues (no longer derived from the connection
  string). `Venue.connect` falls back to the public `did:web` document on an
  auth-gated venue.
- **Type safety** — public inputs are `unknown` (not `any`), operation
  execution is generic (`run<T = unknown>`), and `Asset.run`/`invoke` now
  thread the `options` argument (e.g. UCAN proofs) through to the
  OperationManager. `no-unsafe-*` lint rules are enforced via a type-aware
  ESLint flat config. Tooling and dependencies refreshed for release hygiene.

### Fixed

- **Asset `Operation`/`DataAsset` detection** — checked a phantom
  `metadata.operation` wrapper; the venue returns metadata directly.
- **`Grid.connect` auth caching** — a second connect with different auth no
  longer returns the first venue; the cache is keyed by id *and* auth.
- **Asset caching** — removed the stale module-level `getMetadata` cache;
  binary content uploads are no longer mislabeled `application/json`.

### Removed

- **`AgentManager.query`** — superseded by `info()` (see above).

## 1.6.0-next.0

Prerelease baseline (published to the `next` dist-tag). Prior history is in the
Git log and GitHub releases.
