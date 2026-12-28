import { Agent } from "./Agent";
import { Asset } from "./Asset";
import { Auth } from "./Credentials";
import { Job } from "./Job";
import { Venue } from "./Venue";

export interface VenueOptions {
  baseUrl?: string;
  venueId?: string;
  name?:string;
  description?:string;
  auth?:Auth;
  /** Status observed while connecting — seeds {@link Venue.lastKnownStatus}. */
  status?: StatusData;
}

// Venue Constructor interface (for static members)
export interface VenueConstructor {
  new(): VenueInterface;
  connect(venueId: string | Venue, auth?: Auth):Promise<Venue>;
}

export interface InvokeOptions {
  ucans?: string[];
  /**
   * Execute this run as a memory-only private job, through `POST /api/v1/run`
   * (the venue must enable private jobs). Only supported by `run()`.
   */
  private?: boolean;
  /**
   * Have `run()` call `POST /api/v1/run`, which answers with the operation's
   * result instead of a Job. The venue may still record a job, but the answer
   * carries the operation's `secretFields` in plain text (e.g. a new token's
   * bearer), where the job record shows `"HIDDEN"`. Ignored by `invoke()`.
   */
  direct?: boolean;
}

/**
 * The venue's operation-execution surface, as the typed managers consume it.
 * `run<T>` returns the operation's result typed as `T` (defaults to `unknown`,
 * so an un-parameterised call stays type-safe rather than leaking `any`).
 */
export interface OperationRunner {
  run<T = unknown>(assetId: string, input?: unknown, options?: InvokeOptions): Promise<T>;
}

export interface VenueInterface {
  baseUrl: string;
  venueId: string;
  metadata: VenueData;
  auth: Auth;

  status():Promise<StatusData>;
  getJob(jobId:string):Promise<Job>;
  listJobs():Promise<string[]>;
  getAsset(assetId: AssetID): Promise<Asset>;
  listAssets(options: CatalogListOptions & { expand: 'metadata' }): Promise<ExpandedAssetList>;
  listAssets(options?: CatalogListOptions): Promise<AssetList>;
  didDocument(): Promise<DIDDocument>;
  mcpDiscovery(): Promise<MCPDiscovery>;
  agentCard(): Promise<AgentCard>;
  listSecrets(): Promise<string[]>;
  deleteSecret(name: string): Promise<void>;
  agent(agentId: string): Agent;
  close(): void;

}

export type AssetID = string;

export interface AssetMetadata {
  [key: string]: any;
  name?: string;
  description?: string;
  type?: string;
  created?: string;
  updated?: string;
  operation?: OperationDetails;
  content?: ContentDetails;
  input?: any;
  output?: any;
}

export interface VenueData {
  description?: string;
  name?:string;

}
/** Type for metadata.operation */
export interface OperationDetails {
  [key: string]: any;
  adapter?: string;
  input?: any;
  output?: any;
  steps?: any[];
  result?: any;
}

/** Type for metadata.content */
export interface ContentDetails {
  [key: string]: any;
}

export interface OperationPayload {
  [key: string]: any;
}

export interface ContentHashResult {
  hash: string;
}

/** Paging/ordering for {@link JobManager.history}. */
export interface JobHistoryOptions {
  /** Rows to skip from the ordered start (default 0). */
  offset?: number;
  /** Maximum rows to return (default 50). */
  limit?: number;
  /** `desc` (default) is newest-first, the order a history view wants. */
  order?: 'asc' | 'desc';
}

/** One page of job history: the rows plus the window they were drawn from. */
export interface JobHistoryPage {
  items: JobMetadata[];
  /** Authoritative total at the moment the page was read. */
  total: number;
  offset: number;
  limit: number;
}

/**
 * What a venue answers to `PUT /jobs/{id}/{cancel,pause,resume}` from 0.12:
 * that it accepted the control, without the job's input, output or history
 * (controlling a job needs `job/manage`, reading it `job/read`). Read the job
 * (`jobs.get`) for its status afterwards. Venues before 0.12 answered with the
 * job record instead.
 */
export interface JobControlAck {
  id: string;
  accepted: boolean;
}

export interface JobMetadata {
  id?: string;
  name?:string;
  status?: RunStatus;
  created?: string;
  updated?: string;
  input?: unknown;
  output?: unknown;
  /** The operation reference that was invoked, verbatim: a venue path
   *  (`v/ops/json/merge`), a caller-namespace path (`o/my-tool`), a DID URL, or
   *  a bare hash when the caller pinned a definition explicitly. An inline
   *  definition has no reference, so its own metadata hash stands in. Records
   *  written by venues before 0.9.9 always carry the resolved hash, so readers
   *  must accept both forms (covia#499).
   *
   *  A path is a mutable binding: re-invoking this reference runs whatever
   *  definition sits at that path now, which is not necessarily the one that
   *  ran for this job. Invoke by hash when the record must pin the exact
   *  definition.
   *
   *  Replaces the never-populated `operation` field — the venue has always
   *  emitted this as `op`. */
  op?: string;
  /** Id (hex) of the nearest *recorded* job inside whose execution this job was
   *  dispatched; absent on top-level jobs (covia#500). Transient wrappers never
   *  appear in a record, so a recorded grandchild dispatched through a
   *  transient layer links straight to its recorded ancestor.
   *
   *  Only the up-link is stored: there is no `root`, no children list and no
   *  children query. Reconstruct a tree by tracing `parent` across the jobs you
   *  hold. Links are venue- and user-local — a job run on another venue through
   *  the grid adapter carries none. */
  parent?: string;
  caller?: string;
  /** Why the job failed, in words: complete on its own. */
  error?: string;
  /** Optional machine-readable failure code, defined by the adapter that
   *  failed the job (e.g. `agent:unknown-session`, `model:declined`; see
   *  {@link ErrorCodes}). Absent when the adapter gives none: never infer one
   *  from `error`'s wording. */
  errorCode?: string;
  /** Optional structured facts about a failure, defined by its producer, e.g.
   *  `{provider, model, category}` for `model:declined`. Nothing a caller
   *  must know is only here. Absent on venues before covia 0.13. */
  info?: Record<string, unknown>;
  [key: string]: unknown;
}

/**
 * Failure codes the venue documents (covia `venue/docs/JOBS.md`). A job's
 * `errorCode` is adapter-defined and open-ended, so treat this list as the
 * known ones, not all of them.
 */
export const ErrorCodes = {
  /** A chat, query or context call named a session that does not exist, or
   *  one the caller is not a party to (covia#741). Start a fresh session. */
  AGENT_UNKNOWN_SESSION: 'agent:unknown-session',
  /** A request or chat reached a suspended agent. */
  AGENT_SUSPENDED: 'agent:suspended',
  /** The model's provider declined to answer. `info` is
   *  `{provider, model, category}`; the session stays usable (covia#805). */
  MODEL_DECLINED: 'model:declined',
  /** No connection to the model's provider was made, so it received nothing
   *  and sending the call again is safe. `info` is `{provider, model}`. */
  MODEL_NOT_SENT: 'model:not-sent',
  /** The provider was reached, but the connection broke or the time ran out
   *  before its answer was complete. It may have run the call and charged for
   *  it. `info` is `{provider, model}`, or only `{model}` when the agent
   *  stopped waiting first (`llmTimeoutMs`). */
  MODEL_NO_RESPONSE: 'model:no-response',
  /** The provider answered with an error. `info` is `{provider, model}` and,
   *  where the answer gave them, `httpStatus`, `providerCode` (a string or a
   *  number), `providerMetadata` and `retryAfter` (seconds to wait). */
  MODEL_PROVIDER_ERROR: 'model:provider-error',
} as const;

/** Read a failure's `errorCode` from a job record or an error body. */
function failureCode(source: unknown): string | undefined {
  if (!source || typeof source !== 'object') return undefined;
  const code = (source as { errorCode?: unknown }).errorCode;
  return typeof code === 'string' ? code : undefined;
}

/** Read a failure's `info` map from a job record or an error body. */
function failureInfo(source: unknown): Record<string, unknown> | undefined {
  if (!source || typeof source !== 'object') return undefined;
  const info = (source as { info?: unknown }).info;
  return info && typeof info === 'object' && !Array.isArray(info)
    ? info as Record<string, unknown>
    : undefined;
}

export interface InvokePayload {
  assetId: AssetID;
  payload: OperationPayload;
}

export enum RunStatus {
  COMPLETE = "COMPLETE",
  FAILED = "FAILED",
  PENDING = "PENDING",
  STARTED = "STARTED",
  CANCELLED = "CANCELLED",
  TIMEOUT = "TIMEOUT",
  REJECTED = "REJECTED",
  INPUT_REQUIRED= "INPUT_REQUIRED",
  AUTH_REQUIRED = "AUTH_REQUIRED",
  PAUSED = "PAUSED"
}

/** Alias for RunStatus — matches Python SDK naming */
export const JobStatus = RunStatus;
export type JobStatus = RunStatus;

export interface StatusData {
  url?:string;
  ts?:string;
  status?:string;
  did?:string;
  name?:string;
  /** Venue platform version (e.g. "0.3.0"). Absent on venues before 0.3. */
  version?:string;
  /** The venue's state schema version (covia#790), a number that rises when
   *  the venue's stored state changes shape. Absent on venues before covia
   *  0.13, which also lack session settings (`sessionConfig`,
   *  `agents.updateSession`) and user settings (`users.updateConfig`). */
  venueVersion?: number;
  /** The venue's time zone id, e.g. `Europe/London` or `GMT` (covia#801). An
   *  agent is told today's date in its owner's zone (`UserConfig.timezone`),
   *  else in this one. Absent on venues before covia 0.13. */
  timezone?: string;
  /** The UCAN profile version the venue implements. */
  ucanProfile?: string;
  stats?:StatsData;
  /** Curated admission-policy fields (#255) — safe to state to any caller.
   *  Absent on venues before this shipped; treat as unknown, not false. */
  access?: StatusAccess;
}
/** What signed-out callers may do on a venue (`auth.public.caps`), by class
 *  only. `custom` names no particular write, so it promises none. */
export type PublicCaps = 'disabled' | 'read-only' | 'unrestricted' | 'custom';
export interface StatusAccess {
  public: boolean;
  userAutoCreate: boolean;
  /** Anonymous scope (covia#562). Absent on venues before it shipped. Every
   *  signed-out caller shares one account (`<venue>:public`), so anything
   *  written under this scope is visible to other anonymous callers. */
  publicCaps?: PublicCaps;
}
export interface StatsData {
  assets?: number;
  users?: number;
  ops?: number;
  jobs?: number;
}
export interface AssetListOptions {
  offset?: number;
  limit?: number;
  expand?: 'metadata';
}
/**
 * Options for the venue-wide catalog listing (`GET /api/v1/assets`).
 * `kind` restricts it to assets that carry an operation (`'operation'`) or to
 * those that do not (`'data'`); the venue filters before paging, so `offset`
 * counts filtered entries and `total` is the filtered size. Venues older than
 * covia 0.9.9 ignore `kind` and return the whole catalog, so a caller that
 * depends on the split should still check each item.
 */
export interface CatalogListOptions extends AssetListOptions {
  kind?: 'operation' | 'data';
}

export interface AssetList {
  items: string[];
  total: number;
  offset: number;
  limit: number;
}

// One venue-catalog item with its metadata inlined — what AssetList.items
// holds when list() is called with { expand: 'metadata' }, sparing the
// caller a per-id hydration round trip.
export interface AssetListItem {
  id: string;
  metadata: AssetMetadata;
}

export interface ExpandedAssetList {
  items: AssetListItem[];
  total: number;
  offset: number;
  limit: number;
}

// The caller's own per-user a/ namespace (populated by AssetManager.store/
// pin) — a separate bucket from the venue-wide catalog AssetList reads, so
// items carry a name/type/description summary rather than bare id strings.
export interface AssetSummary {
  /** The content hash, bare hex. */
  id: string;
  /**
   * The asset's full address, `<caller DID>/a/<hash>`: what to pass to
   * `get()` or `getContent()`. A bare hash would be read as the venue's own.
   */
  ref?: string;
  name?: string;
  type?: string;
  description?: string;
}

/** An own-asset summary with its metadata, from `listMine({ expand: 'metadata' })`. */
export interface ExpandedAssetSummary extends AssetSummary {
  metadata: AssetMetadata;
}

export interface MyAssetList {
  items: AssetSummary[];
  total: number;
  offset: number;
  limit: number;
}

export interface ExpandedMyAssetList {
  items: ExpandedAssetSummary[];
  total: number;
  offset: number;
  limit: number;
}

export interface MCPDiscovery {
  mcp_version?: string;
  server_url?: string;
  description?: string;
  tools_endpoint?: string;
  endpoint?: Record<string, any> | string;
  [key: string]: any;
}

/** One tool as MCP describes it (`tools/list`). */
export interface MCPTool {
  name: string;
  description?: string;
  inputSchema: Record<string, unknown>;
  outputSchema?: Record<string, unknown>;
  [key: string]: any;
}

/** One page of `tools/list`. `nextCursor` absent = the last page. */
export interface MCPToolPage {
  tools: MCPTool[];
  nextCursor?: string;
}

/** One content block of a tool result. */
export interface MCPContent {
  type: string;
  text?: string;
  [key: string]: any;
}

/**
 * The result of `tools/call`. `isError` marks a tool that ran and failed —
 * a successful protocol call reporting a failed tool — as distinct from a
 * protocol error, which throws `MCPError` instead.
 */
export interface MCPToolResult {
  content?: MCPContent[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
  [key: string]: any;
}

/**
 * A2A agent card from `GET /.well-known/agent-card.json`.
 * Field names mirror the A2A v1.0 wire format the venue serves (via the
 * official A2A Java SDK). The index signature preserves any spec fields a
 * given venue build adds (e.g. `securitySchemes`, `protocolVersion`).
 */
export interface AgentCard {
  name: string;
  description?: string;
  version?: string;
  provider?: Record<string, any>;
  capabilities?: Record<string, any>;
  defaultInputModes?: string[];
  defaultOutputModes?: string[];
  skills?: Record<string, any>[];
  supportedInterfaces?: Record<string, any>[];
  preferredTransport?: string;
  [key: string]: any;
}

export interface DIDDocument {
  id: string;
  '@context'?: string | string[];
  [key: string]: any;
}

export interface OperationInfo {
  name: string;
  asset: string;
  description?: string;
  input?: any;
  output?: any;
  [key: string]: any;
}

/** A single server-sent event received from a Covia venue. */
export interface SSEEvent {
  event: string | null;
  data: string;
  id: string | null;
  retry: number | null;
  /** Parse the event data as JSON. */
  json: () => unknown;
}

// ── Agent Types ──

export enum AgentStatus {
  SLEEPING = "SLEEPING",
  RUNNING = "RUNNING",
  SUSPENDED = "SUSPENDED",
  TERMINATED = "TERMINATED"
}

/** One capability an agent may use: an ability (`can`) over a resource (`with`). */
export interface AgentCap {
  with: string;
  can: string;
}

/**
 * An agent's authority, its config's `caps`. The agent acts with its
 * controller's authority narrowed by these: `"unrestricted"` is all of it, a
 * list narrows it, and an empty list leaves none. On venues from 0.11 an agent
 * created without `caps`, or given `caps: null`, has no authority for its tool
 * calls; `agent:info` shows an unrestricted agent as `"unrestricted"`.
 */
export type AgentCaps = 'unrestricted' | AgentCap[];

/** Creates a new name only. Use update to preserve an existing agent and its history. */
export interface AgentCreateInput {
  agentId: string;
  /** The agent's config. Set `caps` (see `AgentCaps`): without it the agent
   *  has no authority for its tool calls on venues from 0.11. Set
   *  `acceptTasks: true` for the agent to take `request`: on venues from 0.12
   *  an agent whose config doesn't set it fails every request ("does not take
   *  tasks"). Creating with no config at all, or from a standard template
   *  other than `minimal`, sets it for you. */
  config?: Record<string, any> & { caps?: AgentCaps; acceptTasks?: boolean };
  state?: Record<string, any>;
}

export interface AgentCreateResult {
  agentId: string;
  status: string;
  address?: string;
  /** Non-fatal advisories (venue 0.5+): present only when the config looks
   *  misconfigured but create still succeeded — e.g. an Ollama model whose
   *  tool-calling can't be confirmed, or declared tools that don't resolve
   *  on the venue. Each entry is a human-readable message. */
  warnings?: string[];
}

export interface AgentRequestInput extends AgentRequestOptions {
  agentId: string;
  input?: any;
}

/**
 * Options for `agents.request` / `agent.request` (#124). Everything except
 * `wait` is sent to the venue's `agent:request` under the same name.
 */
export interface AgentRequestOptions {
  /** Client-side wait policy, never sent to the venue (#112): `true` /
   *  omitted blocks for the result, `false` (or `0`) returns a snapshot at
   *  once, a number waits up to that many ms. The venue's own `timeout`
   *  input is not exposed: it only applies on the venue's synchronous run
   *  path, and the SDK invokes through `/api/v1/invoke`. */
  wait?: boolean | number;
  /** Continue an existing session; requests sharing a session id are one
   *  conversation. Hex, with or without `0x`. */
  sessionId?: string;
  /** JSON Schema for the task result: the target shape shown to the agent,
   *  advisory unless `strict` is set. */
  responseSchema?: Record<string, unknown>;
  /** Enforce `responseSchema` when the task completes (venue default false). */
  strict?: boolean;
  /** Mutable Covia path for structural result handoff, e.g.
   *  `w/pipeline/run1/chapter1` or `t/stage1`. */
  outputPath?: string;
  /** Untrusted context to pre-load into a new session, keyed by source. */
  loads?: Record<string, unknown>;
  /** Settings for the session this request creates, applying there in place
   *  of the agent's config. Only when the request creates the session: change
   *  an existing one's with `agents.updateSession`. Needs the authority
   *  `agents.update` needs. Venues before covia 0.13 would ignore it, so the
   *  SDK refuses it there with `UnsupportedVenueFeatureError`. */
  sessionConfig?: AgentSessionSettings;
}

/**
 * A session's own settings (covia `AGENT_SESSIONS.md` §4.4): agent config keys
 * that apply in that session in place of the agent's. A setting the session
 * does not carry is the agent's.
 */
export interface AgentSessionSettings {
  /** Who may talk to the agent in this session and add to it: `"owner"`,
   *  `"venue"`, `"anyone"`, or principal DIDs. Replaces the session's parties. */
  accepts?: 'owner' | 'venue' | 'anyone' | string[];
  /** The LLM operation the session runs on. Naming another one drops the
   *  agent's `model`, `url`, `apiKey`, options and profile for this session. */
  llmOperation?: string;
  /** The model the session runs on. A session of an external agent cannot
   *  set the model keys: its backend chooses. */
  model?: string;
  url?: string;
  apiKey?: string;
  modelOptions?: Record<string, unknown>;
  modelProfile?: string;
  providerOptions?: Record<string, unknown>;
}

/** Options for `agents.chat` / `agent.chat` beyond the session id. */
export interface AgentChatOptions {
  /** Settings for the session this chat creates. Only when `sessionId` is
   *  omitted. See {@link AgentRequestOptions.sessionConfig}. */
  sessionConfig?: AgentSessionSettings;
}

/** Changes for `agents.updateSession`. */
export interface AgentUpdateSessionChanges {
  /** Settings to set, each replacing the session's own. Values may not be null. */
  set?: AgentSessionSettings;
  /** Settings to clear, so the agent's apply again. None may also be in `set`. */
  remove?: (keyof AgentSessionSettings)[];
}

/** Result of `agents.updateSession` (venue `agent:updateSession`). */
export interface AgentUpdateSessionResult {
  agentId: string;
  /** Canonical `<ownerDID>/g/<agentId>` address. */
  address?: string;
  sessionId: string;
  /** The session's own settings after the change; empty when it has none. */
  config: AgentSessionSettings;
}

/** Options for `agents.cancelTurn`. */
export interface AgentCancelTurnOptions {
  /** Stop only this running tool call, by the `id` its `tool:start` event
   *  gave. The turn carries on, and the model is told not to repeat it. */
  toolCallId?: string;
  /** Why it is stopped: the `error` of the jobs it cancels, and what the
   *  model is told when only a tool call is stopped. */
  reason?: string;
}

/** Result of `agents.cancelTurn` (venue `agent:cancelTurn`). */
export interface AgentCancelTurnResult {
  agentId: string;
  /** Canonical `<ownerDID>/g/<agentId>` address. */
  address?: string;
  sessionId: string;
  /** Present when one tool call was named. */
  toolCallId?: string;
  /** Whether there was a running turn, or tool call, to stop. `false` is not
   *  an error: nothing was running, or it had just finished. */
  cancelled: boolean;
}

export interface AgentRequestResult {
  id: string;
  status: string;
  output?: any;
  /** On a snapshot: the agent the task was submitted to. */
  agentId?: string;
  /** On a snapshot: the session the task runs in, when known. */
  sessionId?: string;
}

export interface AgentMessageInput {
  agentId: string;
  message: any;
}

export interface AgentMessageResult {
  agentId: string;
  delivered: boolean;
}

export interface AgentChatInput {
  agentId: string;
  message: any;
  sessionId?: string;
}

export interface AgentChatResult {
  agentId: string;
  sessionId: string;
  response: any;
}

export interface AgentTriggerInput {
  agentId: string;
}

export interface AgentTriggerResult {
  agentId: string;
  status: string;
  result?: any;
  taskResults?: any[];
}

export interface AgentListInput {
  includeTerminated?: boolean;
}

/** Counts of an agent's pending jobs paused on a person (covia#557):
 *  `input` → `INPUT_REQUIRED`, `auth` → `AUTH_REQUIRED`. Derived on each read
 *  and independent of the agent's lifecycle `status` (a SLEEPING agent can be
 *  awaiting input). Does not say the viewer is the intended responder. */
export interface AgentAwaiting {
  input: number;
  auth: number;
}

export interface AgentListResult {
  /** Always objects. The invoke op returns enriched entries; the job-free GET
   *  returns bare id strings, which the SDK normalises to `{agentId}` — so
   *  `status`/`tasks` are present only when the venue supplied them. */
  agents: Array<{
    agentId: string;
    status?: string;
    tasks?: number;
    /** Absent on venues before covia#557, and on bare-id entries. */
    awaiting?: AgentAwaiting;
  }>;
}

export interface AgentDeleteInput {
  agentId: string;
  remove?: boolean;
}

export interface AgentDeleteResult {
  agentId: string;
  address?: string;
  /** Present on logical termination; absent on physical removal. */
  status?: string;
  removed?: boolean;
}

export interface AgentSuspendResult {
  agentId: string;
  status: string;
}

export interface AgentRenameSessionResult {
  agentId: string;
  sessionId: string;
  /** Absent when the title was cleared (an omitted/blank title on the call). */
  title?: string;
}

/** Result of `agents.compactSession` (#125, venue `agent:compact-session`). */
export interface AgentCompactSessionResult {
  agentId: string;
  /** The session's lattice address. */
  address: string;
  sessionId: string;
  /** False when there was nothing to compact. */
  compacted: boolean;
  /** Live conversation entries folded into the summary by this compaction. */
  archivedTurns: number;
  /** Leaf entries retained, recursively, under the resulting segment. */
  turnCount: number;
}

/** Result of `agents.reloadContext` (#125, venue `agent:reload-context`). */
export interface AgentReloadContextResult {
  agentId: string;
  /** The session's lattice address. */
  address: string;
  sessionId: string;
  /** True when a cached provider prefix was cleared. */
  reloaded: boolean;
  /** Number of frame prefixes cleared. */
  frames: number;
}

export interface AgentResumeInput {
  agentId: string;
  autoWake?: boolean;
}

export interface AgentUpdateInput {
  agentId: string;
  config?: Record<string, any>;
  state?: Record<string, any>;
}

export interface AgentCancelTaskInput {
  agentId: string;
  taskId: string;
}

export interface AgentInfoResult {
  agentId: string;
  status: string;
  config?: Record<string, any>;
  stateConfig?: Record<string, any>;
  timelineLength?: number;
  tasks?: number;
  /** Absent on venues before covia#557; treat as unknown, not zero. */
  awaiting?: AgentAwaiting;
  /** The principal whose authority the agent acts with, narrowed by its
   *  `caps` (venue 0.11+). */
  controller?: string;
  error?: string;
}

/** Metadata stored on a conversational agent session. Venues may add fields. */
export interface AgentSessionMetadata {
  id?: string;
  parties?: string[];
  title?: string;
  status?: string;
  created?: number;
  started?: number;
  lastActivity?: number;
  turns?: number;
  turnCount?: number;
  [key: string]: unknown;
}

/** The four roles a stored conversation turn may carry. */
export type AgentSessionRole = 'system' | 'user' | 'assistant' | 'tool';

/**
 * One persisted conversation turn (AGENT_CONTEXT.md §1.1 `Turn`).
 *
 * Most turns carry text in `content`; a tool result may instead carry its typed
 * map or vector in `structuredContent`. Provider-specific continuation state
 * (`providerState`) is deliberately absent — it is opaque, is omitted from
 * retrospective session projections, and is not part of a readable transcript.
 */
export interface AgentSessionMessage {
  role: AgentSessionRole;
  content?: unknown;
  /** A typed tool result, in place of textual `content`. */
  structuredContent?: unknown;
  /** Present on an assistant turn that called tools. */
  toolCalls?: unknown[];
  /** A `tool` turn's matching call id. */
  id?: string;
  name?: string;
  isError?: boolean;
  /** `true` on an assistant reply that broke off part-way, because its model
   *  call failed or its turn was stopped; `content` is the text that had
   *  arrived. Absent on complete replies, and on venues before covia 0.13. */
  interrupted?: boolean;
  ts?: number;
  source?: string;
  caller?: string;
  /** The job that delivered this turn — links it back to the calling job. */
  jobId?: string;
  tokens?: number;
}

/**
 * A legacy archived run of turns that compaction replaced with a summary
 * (AGENT_CONTEXT.md §1.1 `CompactedSegment`). `items` is the exact recursively
 * archived vector (new frame histories use backward historyRange references), so no history is lost — {@link AgentSession.conversation}
 * expands it back into the transcript.
 */
export interface AgentCompactedSegment {
  summary: string;
  /** How many turns the summary stands in for. */
  turns?: number;
  items: unknown[];
}

/** A session record read directly from `g/<agentId>/sessions`. */
export interface AgentSession {
  /** `0x` hex, the form `chat` returns a `sessionId` in on venues from 0.12. */
  id: string;
  metadata: AgentSessionMetadata;
  pending: unknown[];
  /**
   * Raw goal-tree frames, newest last. `frames[0]` is the root frame and a flat
   * `llmagent` session has only that one. Kept verbatim for callers that need
   * frame-level state; for the readable transcript use {@link conversation}.
   */
  frames: unknown[];
  /**
   * The session transcript: every frame's turns, in order, with compacted
   * segments expanded back into the turns they archived.
   *
   * This is the field a chat UI renders, and the supported replacement for
   * reading raw `frames[].conversation`. It reads both the legacy nested
   * `conversation` frames and the versioned `history` / `contextStart` frames
   * the venue migrates to (SDK 1.24.1 and later), so callers see the same turns
   * before and after migration. Turns keep their original fields (provenance,
   * structured content, tool calls and results, provider data) and include
   * internal tool activity and an unanswered tail; they are a record of the
   * session, not of what was delivered to a user.
   *
   * Child goal-tree frames are appended after the root frame's turns. To read
   * one frame's dialogue on its own, use {@link frames}. A malformed or
   * unsupported frame throws instead of yielding a different transcript.
   */
  conversation: AgentSessionMessage[];
  wakeTime?: number;
  /** The session's own settings (`sessionConfig`, `agents.updateSession`),
   *  applying in it in place of the agent's. Absent when it has none. */
  config?: AgentSessionSettings;
}

export interface AgentSessionListOptions {
  offset?: number;
  limit?: number;
  /**
   * `desc` is newest-first. Session ids are timestamp-prefixed, so the index is
   * already chronological and the window is taken from its end — the order
   * holds across pages, unlike sorting one page after the fact.
   */
  order?: 'asc' | 'desc';
}

export interface AgentSessionPage {
  items: AgentSession[];
  total: number;
  offset: number;
  limit: number;
}

/** Forks into an unused name; replacement requires explicit deletion first. */
export interface AgentForkInput {
  sourceId: string;
  agentId: string;
  config?: Record<string, any>;
  includeTimeline?: boolean;
}

export interface AgentForkResult {
  agentId: string;
  address?: string;
  status: string;
  forkedFrom: string;
}

export interface AgentContextInput {
  agentId: string;
  task?: any;
}

export interface AgentCompleteTaskResult {
  agentId: string;
  taskId: string;
  status: string;
}

export interface AgentFailTaskResult {
  agentId: string;
  taskId: string;
  status: string;
}

/** Fields present on every agent run-loop event frame (covia#394). */
export interface AgentEventEnvelope {
  seq: number;
  ts: number;
  agentId: string;
  address: string;
}

export interface AgentRunStartEvent extends AgentEventEnvelope {
  type: 'run:start';
  run: number;
}

export interface AgentRunEndEvent extends AgentEventEnvelope {
  type: 'run:end';
  run: number;
  status: AgentStatus;
  cycles: number;
}

export interface AgentCycleStartEvent extends AgentEventEnvelope {
  type: 'cycle:start';
  run: number;
  cycle: number;
  op?: string;
  sessionId?: string;
  jobId?: string;
  jobs?: string[];
  tasks: unknown;
  messages: unknown;
  pending: unknown;
}

export interface AgentCycleEndEvent extends AgentEventEnvelope {
  type: 'cycle:end';
  run: number;
  cycle: number;
  ms: number;
  response?: unknown;
  error?: string;
  tokens?: unknown;
  timeline?: unknown;
  /** `true` when the cycle was stopped (`agents.cancelTurn`, a suspension);
   *  `error` then says why. */
  cancelled?: boolean;
  detail?: { turns: unknown };
}

export interface AgentInferenceStartEvent extends AgentEventEnvelope {
  type: 'inference:start';
  op: string;
  model?: string;
  messages: unknown;
  tools: unknown;
  bytes: number;
  budget: unknown;
  depth?: number;
}

/** The model is still answering (venues from covia 0.13), a few times a
 *  second at most. */
export interface AgentInferenceProgressEvent extends AgentEventEnvelope {
  type: 'inference:progress';
  /** The whole text of the reply so far: it replaces the previous event's, so
   *  never append it. Absent while only reasoning, tool calls or keep-alives
   *  arrive. */
  content?: string;
  depth?: number;
}

export interface AgentInferenceEndEvent extends AgentEventEnvelope {
  type: 'inference:end';
  ms: number;
  model?: string;
  /** The reply's text; beside `error`, the text that had arrived. */
  content?: unknown;
  toolCalls?: { id: string; name: string }[];
  tokens?: unknown;
  error?: string;
  depth?: number;
}

export interface AgentToolStartEvent extends AgentEventEnvelope {
  type: 'tool:start';
  id: string;
  name: string;
  depth?: number;
  detail: { input: unknown };
}

/** The operation a running tool call invoked reported progress (venues from
 *  covia 0.13). */
export interface AgentToolProgressEvent extends AgentEventEnvelope {
  type: 'tool:progress';
  /** The call's id, as its `tool:start` event gave it. */
  id: string;
  name: string;
  /** The operation's own line for a person. */
  message?: string;
  depth?: number;
  /** The whole progress record, `{message, data?}`. Absent with `detail: false`. */
  detail?: { progress: unknown };
}

export interface AgentToolResultEvent extends AgentEventEnvelope {
  type: 'tool:result';
  id: string;
  name: string;
  ms: number;
  isError?: boolean;
  depth?: number;
  detail: { result: unknown };
}

export interface AgentStatusEvent extends AgentEventEnvelope {
  type: 'status';
  status: AgentStatus;
  error?: string;
}

/** One frame from the venue's agent run-loop event stream (`GET
 *  /agents/{id}/sse`, covia#394), discriminated on `type`. */
export type AgentEvent =
  | AgentRunStartEvent
  | AgentRunEndEvent
  | AgentCycleStartEvent
  | AgentCycleEndEvent
  | AgentInferenceStartEvent
  | AgentInferenceProgressEvent
  | AgentInferenceEndEvent
  | AgentToolStartEvent
  | AgentToolProgressEvent
  | AgentToolResultEvent
  | AgentStatusEvent;

export interface AssetPinResult {
  path: string;
  hash: string;
}

export interface WorkspaceCopyResult {
  /** 0.3.0 (#147): `false` = copy created a new value at the destination, `true` = it replaced an existing one. */
  existed?: boolean;
  /** 0.3.0: present and true only if a new parent path was built at the destination. */
  pathCreated?: boolean;
}

export interface WorkspaceInspectInput {
  paths: string | string[];
  budget?: number;
  compact?: boolean;
}

export interface WorkspaceInspectResult {
  /** Rendered string for a single path, or a `{path: string}` map for multiple. */
  result: string | Record<string, string>;
}

// ── Workspace Types ──

export interface WorkspaceReadInput {
  path: string;
  maxSize?: number;
}

export interface WorkspaceReadResult {
  exists: boolean;
  value?: any;
  truncated?: boolean;
  /** Convex type name; included on a truncated read (0.3.0) so the caller can
   *  fall back to `list` (map) or `slice` (sequence) instead of guessing. */
  type?: string;
  /** 0.3.0: encoded size in bytes (always present). */
  valueBytes?: number;
}

export interface WorkspaceWriteInput {
  path: string;
  value: any;
}

export interface WorkspaceWriteResult {
  /** 0.3.0 (#147): `false` = a new value was created, `true` = an existing one was replaced (a stored null counts as present). */
  existed?: boolean;
  /** 0.3.0: true iff the write built a new parent path; omitted otherwise. */
  pathCreated?: boolean;
}

export interface WorkspaceDeleteInput {
  path: string;
}

export interface WorkspaceDeleteResult {
  /** 0.3.0 (#147): `true` = a value was present and removed, `false` = idempotent no-op. (Pre-0.3.0 this was a constant `true`, then an empty object.) */
  deleted?: boolean;
}

export interface WorkspaceAppendInput {
  path: string;
  value: any;
}

export interface WorkspaceAppendResult {
  /** 0.3.0 (#147): `false` = a new collection was created, `true` = an existing one was extended. */
  existed?: boolean;
  /** 0.3.0 (#147): the position the appended element landed at (`newSize - 1`). */
  index?: number;
  /** 0.3.0: vector element count after the append. */
  newSize?: number;
  /** 0.3.0: true iff a new parent path was built. */
  pathCreated?: boolean;
}

/**
 * The execution context a `t/`, `n/` or `c/` scratch read resolves against.
 *
 * A GET carries no execution context of its own, so the venue cannot know which
 * job, agent or session a bare shorthand means. These selectors supply it
 * explicitly (covia#230) and are the only way to read scoped scratch job-free.
 *
 * Each namespace consumes a different part of the scope, and the venue rejects
 * a selector its namespace does not use:
 *
 * | Path | Needs            | Resolves to                                  |
 * |------|------------------|----------------------------------------------|
 * | `n/` | `agent`          | `g/<agent>/n/...`                            |
 * | `c/` | `agent`+`session`| `g/<agent>/sessions/<session>/c/...`         |
 * | `t/` | `agent`+`task`   | `j/<task>/temp/...`                          |
 *
 * A bound scope may therefore carry all three; each read sends only what its
 * own namespace needs.
 */
export interface ExecutionScope {
  /** Agent id (`alice`) or a full agent DID. Required for every scoped read. */
  agent: string;
  /** Task id — the `agent:request` Job whose record holds `t/` scratch. */
  task?: string;
  /** Session id, for `c/` session scratch. */
  session?: string;
}

export interface WorkspaceListInput {
  path?: string;
  limit?: number;
  offset?: number;
}

/** Result of `covia:list` — the direct children of a node. A map lists its
 *  `keys`; sets and vectors report only `type` + `count` (page their elements
 *  with `slice`). */
export interface WorkspaceListResult {
  exists: boolean;
  type: string;
  /** total entries in the collection (the single cardinality word). */
  count?: number;
  /** populated for maps; omitted for sets/vectors/scalars. */
  keys?: string[];
  offset?: number;
}

/**
 * One projected field of one listed record (covia#191).
 *
 * Exactly what a `values/read` of `<parent>/<key>/<field>` returns, down to
 * `valueBytes` — projection is pure composition of reads, not new semantics.
 * So: a stored null is present (`{exists: true, value: null}`), an absent
 * field is `{exists: false}`, and a value past the per-field byte guard
 * withholds `value` and sets `truncated` alongside its `type`.
 */
export type WorkspaceFieldValue = WorkspaceReadResult;

/**
 * A `list` carrying a field projection: the ordinary list result plus, per
 * listed key, the read result of each requested subpath of that key's child.
 *
 * `values` is keyed by the same keys `keys` reports, in the same page —
 * projection applies after `limit`/`offset`.
 */
export interface WorkspaceProjectedList extends WorkspaceListResult {
  values: Record<string, Record<string, WorkspaceFieldValue>>;
}

export interface WorkspaceSliceInput {
  path: string;
  offset?: number;
  limit?: number;
}

export interface WorkspaceSliceResult {
  exists: boolean;
  type?: string;
  values?: any[];
  /** total entries in the collection (the single cardinality word). */
  count?: number;
  offset?: number;
}

/** Job-free tally (#177). `exists` = a countable collection is present at the
 *  path (absent path, or a scalar with nothing to descend into → `{exists:false}`,
 *  no `count`; an empty or too-deep collection → `{exists:true, count:0}`). */
export interface WorkspaceCountResult {
  exists: boolean;
  count?: number;
}
/** One group's metrics in `WorkspaceAggregateResult.groups`. `count` today;
 *  numeric reductions (`sum`/`min`/`max`) will add keys additively. */
export interface GroupCount {
  count?: number;
  [key: string]: number | undefined;
}

export interface WorkspaceAggregateResult {
  exists: boolean;
  count?: number;
  /** Present when `groupBy` was supplied: each distinct field value → a
   *  `GroupCount`. An entry lacking the field groups under the `"null"` key.
   *  Σ(group counts) == count. */
  groups?: Record<string, GroupCount>;
}

// ── Memory Types ──

export interface MemoryEntry {
  /** 1-based position used by the venue memory mutation operation. */
  number: number;
  text: string;
  createdAt?: number;
  updatedAt?: number;
}

/** Position affected by a memory mutation and the resulting list size. */
export interface MemoryChange {
  number: number;
  count: number;
}

// ── UCAN Types ──

export interface UCANAttenuation {
  with: string;
  can: string;
}

export interface UCANIssueInput {
  aud: string;
  att: UCANAttenuation[];
  exp: number;
}

/** Result of `ucan:verify` — the diagnostic verdict on a token. */
export interface UCANVerifyResult {
  valid: boolean;
  /** When invalid: a diagnosable reason (expired, bad signature, unparseable, ...). */
  reason?: string;
  iss?: string;
  aud?: string;
  exp?: number;
  /** Delegation hops above this token (0 = a root grant). */
  chainDepth?: number;
  /** The DID that signed the root of the delegation chain. */
  rootIssuer?: string;
  /** Capabilities, each annotated with rootAuthority: owner | venue | refused. */
  att?: Array<UCANAttenuation & { rootAuthority?: string }>;
  /** Present when with/can supplied: whether the token authorises that request. */
  authorises?: boolean;
  [key: string]: unknown;
}

export interface UCANIssueResult {
  /** The issued delegation token — pass as an element of the `ucans` array on
   *  subsequent invokes. */
  token: string;
  [key: string]: unknown;
}

// ── Secret Types ──

export interface SecretSetInput {
  name: string;
  value: string;
}

export interface SecretSetResult {
  name: string;
  stored: boolean;
}

export interface SecretExtractInput {
  name: string;
}

export interface SecretExtractResult {
  name: string;
  value: string;
}

// ── DLFS Types (#253) ──

export interface DLFSEntry {
  name: string;
  type: "file" | "directory";
  size?: number;
  modified?: string;
}

export interface DLFSDrivesResult {
  drives: string[];
}

export interface DLFSListResult {
  entries: DLFSEntry[];
  warnings?: string[];
}

// ── User Types (#255) ──

export interface UserSummary {
  did: string;
  registered: boolean;
  /** True for a venue-managed named account (a did:web identity minted from
   *  a username); false/absent for a plain registered DID. */
  managed?: boolean;
  meta?: Record<string, unknown>;
}

export interface UserListResult {
  users: UserSummary[];
  total: number;
}

export interface UserInfo {
  did: string;
  registered: boolean;
  managed?: boolean;
  meta?: Record<string, unknown>;
  /** The user's settings, when any are set (covia 0.13). */
  config?: UserConfig;
}

/** A user's settings (venue `user:update-config`, covia#801). */
export interface UserConfig {
  /** The zone the user's agents are told today's date in: a zone name such as
   *  `Europe/London`, or an offset such as `+01:00` or `UTC`. Without it the
   *  venue's zone (`StatusData.timezone`) applies. */
  timezone?: string;
}

/** Changes for `users.updateConfig`. */
export interface UserConfigChanges {
  /** Settings to set, each replacing that setting. */
  set?: UserConfig;
  /** Settings to clear, so the venue's default applies again. */
  remove?: (keyof UserConfig)[];
}

/** Result of `users.updateConfig` / `users.setConfig`. */
export interface UserConfigResult {
  did: string;
  /** The user's settings after the change. */
  config: UserConfig;
}

/** One authenticator's lifecycle record. Revocation is a status transition
 *  in place — a revoked entry is retained forever, never deleted, so the
 *  key's full add/revoke history stays visible as an audit tombstone. */
export interface AuthenticationKeyEntry {
  status: "active" | "revoked";
  /** Epoch millis. */
  addedAt: number;
  /** Actor DID that added this key. */
  addedBy: string;
  label?: string;
  /** Epoch millis, present only once status is "revoked". */
  revokedAt?: number;
  /** Actor DID that revoked this key, present only once status is "revoked". */
  revokedBy?: string;
}

/** Keyed by the authenticator's own `did:key:...` string. */
export type AuthenticationKeysMap = Record<string, AuthenticationKeyEntry>;

export interface AuthenticationKeysResult {
  did: string;
  authenticationKeys: AuthenticationKeysMap;
}

export interface AuthenticatorRevokeResult {
  did: string;
  key: string;
  revoked: boolean;
}

/** Result of `users.delete` (covia#536). Repeating the deletion while the
 *  account is still absent returns this same original record. */
export interface UserDeleteResult {
  /** The deleted account's DID. */
  did: string;
  /** When the account was deleted, in ms since the epoch. */
  deletedAt: number;
  /** DID of the caller that deleted it. */
  deletedBy: string;
}

// ── Discovery Types ──

export interface FunctionInfo {
  name: string;
  id: string;
  description?: string;
}

export interface FunctionsResult {
  functions: FunctionInfo[];
}

/** Per-adapter summary the venue materialises at `v/info/adapters/<name>`
 *  (OPERATIONS.md §3). */
export interface AdapterInfo {
  name: string;
  description?: string;
  /** Full catalog paths of the adapter's invocable operations
   *  (`v/ops/...`, `v/test/ops/...`), each runnable via `operations.run`. */
  operations: string[];
}

export interface AdaptersResult {
  adapters: AdapterInfo[];
}

export class CoviaError extends Error {
  public code: number | null;

  constructor(message: string, code: number | null = null) {
    super(message);
    this.name = 'CoviaError';
    this.code = code;
    this.message = message;
  }
}

/**
 * A JSON-RPC error from an MCP endpoint. `code` is the JSON-RPC code (e.g.
 * -32602 invalid params), not an HTTP status — a JSON-RPC error arrives in a
 * 200 response, so it would otherwise read as success.
 */
export class MCPError extends CoviaError {
  public data?: unknown;

  constructor(message: string, code: number, data?: unknown) {
    super(message, code);
    this.name = 'MCPError';
    this.data = data;
  }
}

/** Raised when the Covia API returns an error response (4xx/5xx). */
export class GridError extends CoviaError {
  public statusCode: number;
  public responseBody: unknown;

  constructor(statusCode: number, message: string, responseBody: unknown = null) {
    super(`HTTP ${statusCode}: ${message}`, statusCode);
    this.name = 'GridError';
    this.statusCode = statusCode;
    this.responseBody = responseBody;
  }

  /** The failed job's `errorCode`, which a failed `POST /api/v1/run`
   *  (`run(op, input, { direct: true })`) returns beside its reason. */
  get errorCode(): string | undefined {
    return failureCode(this.responseBody);
  }

  /** The failed job's `info`, which a failed `/api/v1/run` returns too. */
  get info(): Record<string, unknown> | undefined {
    return failureInfo(this.responseBody);
  }
}

/** One failed HTTP request made while resolving/validating a venue connection. */
export interface ConnectionAttempt {
  readonly url: string;
  readonly method: string;
  readonly error: CoviaError;
}

/**
 * Raised when a requested read has no job-free transport on the connected
 * venue. Callers may explicitly invoke the corresponding operation when
 * creating a persisted job is the intended action.
 */
export class UnsupportedVenueFeatureError extends CoviaError {
  /** `message` replaces the default, which is about job-free reads. */
  constructor(public readonly feature: string, message?: string) {
    super(
      message ??
      `The connected venue cannot serve ${feature} without creating a job. ` +
      'Invoke the corresponding operation explicitly if creating a persisted job is intended.',
    );
    this.name = 'UnsupportedVenueFeatureError';
  }
}

export interface CoviaConnectionErrorOptions {
  /** Exact request target for a single transport failure. */
  url?: string;
  /** HTTP method for a single transport failure. */
  method?: string;
  /** Original exception, or the final failed attempt for an aggregate error. */
  cause?: unknown;
  /** Ordered venue base URLs considered by `Venue.connect()`. */
  candidates?: readonly string[];
  /** Ordered failed requests made while validating those candidates. */
  attempts?: readonly ConnectionAttempt[];
}

/**
 * Raised when an HTTP request cannot be made, or when `Venue.connect()` cannot
 * validate any candidate. HTTP responses still use `GridError`; this class is
 * for transport failures and connection-attempt aggregation.
 */
export class CoviaConnectionError extends CoviaError {
  public readonly url: string | null;
  public readonly method: string | null;
  public readonly cause: unknown;
  public readonly candidates: readonly string[];
  public readonly attempts: readonly ConnectionAttempt[];

  constructor(message: string, options: CoviaConnectionErrorOptions = {}) {
    super(message);
    this.name = 'CoviaConnectionError';
    this.url = options.url ?? null;
    this.method = options.method?.toUpperCase() ?? null;
    this.cause = options.cause;
    this.candidates = [...(options.candidates ?? [])];
    this.attempts = [...(options.attempts ?? [])];
  }
}

/**
 * Raised when a known venue address reports a different DID. The instance
 * remains bound to `oldDid`; callers must explicitly reconnect/re-authorise
 * against `newDid` rather than silently continuing under a new identity.
 */
export class VenueIdentityChangedError extends CoviaError {
  constructor(
    public readonly oldDid: string,
    public readonly newDid: string,
    public readonly baseUrl: string,
  ) {
    super(`Venue identity changed at ${baseUrl}: expected ${oldDid}, received ${newDid}`);
    this.name = 'VenueIdentityChangedError';
  }
}

/** Raised when an operation or polling loop times out. */
export class CoviaTimeoutError extends CoviaError {
  constructor(message: string) {
    super(message);
    this.name = 'CoviaTimeoutError';
  }
}

/** Raised when a job finishes with a non-COMPLETE status. */
export class JobFailedError extends CoviaError {
  public jobData: JobMetadata;

  constructor(jobData: JobMetadata) {
    const id = jobData.id ?? 'unknown';
    const status = jobData.status ?? 'unknown';
    let msg = `Job ${id} ${status}`;
    // The venue records the failure reason on the job's own top-level
    // `error` field (Job.fail() on the server), not under `output` — a
    // failed job generally has no output at all. `output.error` is kept as
    // a fallback for adapters that shape their failure that way instead.
    const output = jobData.output;
    const outputErrText =
      output && typeof output === 'object' && 'error' in output
        ? (output as { error?: unknown }).error
        : undefined;
    const errText = typeof jobData.error === 'string' ? jobData.error : outputErrText;
    if (typeof errText === 'string') {
      msg += `: ${errText}`;
    }
    super(msg);
    this.name = 'JobFailedError';
    this.jobData = jobData;
  }

  /** The job's `errorCode`, when its adapter gave one (see {@link ErrorCodes}). */
  get errorCode(): string | undefined {
    return failureCode(this.jobData);
  }

  /** The job's `info`, structured facts about the failure, when given. */
  get info(): Record<string, unknown> | undefined {
    return failureInfo(this.jobData);
  }
}

/** HTTP 429 from the venue — a rate limit or concurrent-job cap. Carries the
 *  server's Retry-After hint (seconds). Thrown only after the SDK's bounded
 *  automatic retries are exhausted. */
export class RateLimitError extends GridError {
  constructor(message: string, public retryAfterSeconds: number, body?: unknown) {
    super(429, message, body);
    this.name = 'RateLimitError';
  }
}

/** Raised when a requested resource is not found (404). */
export class NotFoundError extends GridError {
  constructor(message: string) {
    super(404, message);
    this.name = 'NotFoundError';
  }
}

/** Raised when an asset is not found (404). */
export class AssetNotFoundError extends NotFoundError {
  public assetId: string;

  constructor(assetId: string) {
    super(`Asset not found: ${assetId}`);
    this.name = 'AssetNotFoundError';
    this.assetId = assetId;
  }
}

/** Raised when a job is not found (404). */
export class JobNotFoundError extends NotFoundError {
  public jobId: string;

  constructor(jobId: string) {
    super(`Job not found: ${jobId}`);
    this.name = 'JobNotFoundError';
    this.jobId = jobId;
  }
}

/** Raised when an exact agent-session lookup finds no session. */
export class AgentSessionNotFoundError extends CoviaError {
  constructor(
    public readonly agentId: string,
    public readonly sessionId: string,
  ) {
    super(`Agent session not found: ${agentId}/${sessionId}`, 404);
    this.name = 'AgentSessionNotFoundError';
  }
}

// ── A2A (Agent-to-Agent, covia-sdk#43) ─────────────────────────────────────
// Bring-your-own-agent: import a remote A2A endpoint or another Covia agent
// as an immutable agent Asset with a mutable `w/a2a/agents/<name>` binding,
// then task it. The local Job mirrors the remote Task's lifecycle — pause
// states (INPUT_REQUIRED, AUTH_REQUIRED) surface as a paused Job a caller
// can inspect and continue via `job.sendMessage()`, same as any other job.

/** Stored authentication binding for an imported A2A agent — a reference to
 *  a secret, never a literal credential. */
export interface A2AAuthRef {
  /** Agent Card-declared API key or Bearer scheme name. */
  scheme?: string;
  /** Bearer auth needed to discover a private card. */
  kind?: 'bearer';
  /** `s/<name>` — the stored secret this binds to. */
  secret: string;
}

export interface A2AImportAgentInput {
  /** Local alias matching `[a-z0-9-]{1,64}`; creates `w/a2a/agents/<name>`. */
  name: string;
  /** Base URL of a standard external A2A agent. Exactly one of `url`/`coviaAgent`. */
  url?: string;
  /** Covia grid agent address: local `g/<agentId>` or full `<ownerDID>/g/<agentId>`. */
  coviaAgent?: string;
  /** Base URL of the venue hosting `coviaAgent` — required for a full address. */
  venue?: string;
  auth?: A2AAuthRef;
}

/** The immutable asset DID URL, mutable workspace binding, and exact agent
 *  asset hash from importing an agent. */
export interface A2AImportAgentResult {
  /** Mutable workspace binding, e.g. `w/a2a/agents/venue-b-bot`. */
  path?: string;
  /** Immutable agent-asset hash. */
  a2aAgentAsset?: string;
  /** Whether the binding was written. */
  stored?: boolean;
  /** Full immutable DID URL of the agent asset. */
  id?: string;
}

/** One part of an A2A message/artifact (v1 wire format). */
export interface A2APart {
  type?: string;
  kind?: string;
  text?: string;
  data?: unknown;
}

export interface A2AMessage {
  role: string;
  parts: A2APart[];
  messageId?: string;
  /** The conversation this message belongs to — a remote Task's `contextId`. */
  contextId?: string;
}

/** The remote A2A Task snapshot a send mirrors onto the local Job's output —
 *  final when the Job reaches a terminal state, a live snapshot while paused. */
export interface A2ATask {
  id?: string;
  contextId?: string;
  status?: { state?: string; timestamp?: string };
  artifacts?: { artifactId?: string; parts?: A2APart[] }[];
  history?: A2AMessage[];
  [key: string]: unknown;
}
