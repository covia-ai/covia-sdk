import { AgentCancelTurnOptions, AgentCancelTurnResult, AgentCompactSessionResult, AgentCreateInput, AgentCreateResult, AgentEvent, AgentRequestResult, AgentMessageResult, AgentChatResult, AgentTriggerResult, AgentListResult, AgentDeleteResult, AgentSuspendResult, AgentUpdateInput, AgentInfoResult, AgentForkInput, AgentForkResult, AgentCompleteTaskResult, AgentFailTaskResult, AgentReloadContextResult, AgentRenameSessionResult, AgentChatOptions, AgentRequestOptions, AgentSession, AgentSessionListOptions, AgentSessionMessage, AgentSessionMetadata, AgentSessionNotFoundError, AgentSessionPage, AgentUpdateSessionChanges, AgentUpdateSessionResult, CoviaTimeoutError, GridError, InvokeOptions, OperationRunner, NotFoundError, StatusData, UnsupportedVenueFeatureError, WorkspaceReadResult, WorkspaceSliceResult, WorkspaceCountResult } from './types';
import { parseSSEStream } from './Utils';
import { venueJson, venueStream, VenueRequestContext } from './VenueTransport';
import { isOperationMissing, ROUTE_MISSING_404 } from './venue-features';
import { descWindow, hexId, isHexId, record, sliceAll } from './values-util';
import type { Job } from './Job';

interface AgentManagerVenue extends VenueRequestContext {
  operations: OperationRunner & {
    invoke(assetId: string, input?: unknown, options?: InvokeOptions): Promise<Job>;
  };
  workspace: {
    read(path: string, maxSize?: number): Promise<WorkspaceReadResult>;
    slice(path: string, offset?: number, limit?: number): Promise<WorkspaceSliceResult>;
    count(path: string, opts?: { depth?: number }): Promise<WorkspaceCountResult>;
  };
  lastKnownStatus?: StatusData;
}

const UPDATE_SESSION_OP = 'v/ops/agent/update-session';
const SESSION_SETTINGS_UNSUPPORTED =
  'The connected venue predates session settings (covia 0.13): it would ignore sessionConfig ' +
  'and has no agent:updateSession.';

const CANCEL_TURN_OP = 'v/ops/agent/cancel-turn';
const CANCEL_TURN_UNSUPPORTED =
  'The connected venue predates stopping a turn (covia 0.13): it has no agent:cancelTurn.';

const SESSION_ROLES: readonly string[] = ['system', 'user', 'assistant', 'tool'];

/** Append one entry if it is a transcript turn. Anything else (a shape from a
 * newer venue, a partially written record) is skipped rather than surfaced as
 * a turn with no role, so a transcript never renders a blank message. */
function pushTurn(e: Record<string, unknown>, out: AgentSessionMessage[]): void {
  if (typeof e.role === 'string' && SESSION_ROLES.includes(e.role)) {
    out.push({ ...e, role: e.role } as AgentSessionMessage);
  }
}

/**
 * Append a legacy frame's conversation entries to `out`, expanding any
 * compacted segment into the turns it archived.
 *
 * An entry is a turn or an archived `{summary, items}` segment
 * (AGENT_CONTEXT.md §1.1). Each pre-migration compaction nests one level
 * deeper, so the walk is iterative with no depth cap, matching the venue's
 * `archivedConversation` (#107). Entries the venue's migration would refuse
 * (a segment whose `items` is not a vector, a legacy entry carrying
 * `historyRange`) throw rather than yield a different transcript.
 */
function collectTurns(entries: unknown[], out: AgentSessionMessage[]): void {
  const stack: [unknown[], number][] = [[entries, 0]];
  while (stack.length) {
    const top = stack[stack.length - 1];
    if (top[1] >= top[0].length) { stack.pop(); continue; }
    const e = record(top[0][top[1]++]);
    if (!e) continue;
    if ('historyRange' in e) throw new Error('Invalid agent frame conversation: historyRange in a legacy frame');
    if (e.summary != null && e.items != null) {
      if (!Array.isArray(e.items)) throw new Error('Invalid agent frame conversation: segment items is not a vector');
      stack.push([e.items, 0]);
      continue;
    }
    pushTurn(e, out);
  }
}

/** Versioned history references always point backward within the same frame.
 * Walk iteratively so repeated compaction cannot exhaust the stack. Venue
 * writers never produce overlapping coverage, so reaching a position twice
 * means invalid data: it throws rather than returning a transcript with turns
 * dropped or repeated (#107). That also bounds the work. */
function collectHistory(frame: Record<string, unknown>, out: AgentSessionMessage[]): void {
  const history = frame.history;
  const start = frame.contextStart;
  if ((frame.historyVersion !== undefined && frame.historyVersion !== 1)
      || 'conversation' in frame || !Array.isArray(history)
      || !Number.isSafeInteger(start) || (start as number) < 0 || (start as number) > history.length) {
    throw new Error('Invalid or unsupported agent frame history');
  }
  const pending: [number, number][] = [[start as number, history.length]];
  const visited = new Set<number>();
  while (pending.length) {
    const [from, end] = pending.pop()!;
    for (let i = from; i < end; i++) {
      if (visited.has(i)) throw new Error('Invalid agent summary historyRange: overlapping coverage');
      visited.add(i);
      const entry = record(history[i]);
      if (!entry) continue;
      if ('historyRange' in entry) {
        const range = entry.historyRange;
        if (typeof entry.summary !== 'string' || 'items' in entry
            || !Number.isSafeInteger(entry.turns) || (entry.turns as number) < 0
            || !Array.isArray(range) || range.length !== 2
            || !range.every(Number.isSafeInteger) || range[0] < 0
            || range[1] < range[0] || range[1] > i) {
          throw new Error('Invalid agent summary historyRange');
        }
        pending.push([i + 1, end], [range[0] as number, range[1] as number]);
        break;
      }
      pushTurn(entry, out);
    }
  }
}

/** The session transcript: every frame's turns in order, compaction expanded.
 * Child goal-tree frames are appended after the root, as they always have
 * been; callers that need one frame's dialogue read `frames` (#107). */
function sessionConversation(frames: unknown[]): AgentSessionMessage[] {
  const turns: AgentSessionMessage[] = [];
  for (const frame of frames) {
    const value = record(frame);
    if (!value) throw new Error('Invalid agent frame: not a map');
    if ('history' in value) collectHistory(value, turns);
    else if ('historyVersion' in value || 'contextStart' in value) {
      throw new Error('Invalid or unsupported agent frame history');
    } else if (value.conversation !== undefined && value.conversation !== null) {
      if (!Array.isArray(value.conversation)) throw new Error('Invalid agent frame conversation: not a vector');
      collectTurns(value.conversation, turns);
    }
  }
  return turns;
}

/**
 * A session record. Its `id` is `0x` hex, the form `agent:chat` and
 * `agent:request` return a `sessionId` in from venue 0.12, whatever form it
 * was read or asked for under.
 */
function sessionRecord(sessionId: string, value: unknown): AgentSession {
  const session = record(value) ?? {};
  const meta: AgentSessionMetadata | undefined = record(session.meta);
  const frames = Array.isArray(session.frames) ? session.frames : [];
  return {
    id: hexId(sessionId),
    metadata: meta ?? {},
    pending: Array.isArray(session.pending) ? session.pending : [],
    frames,
    conversation: sessionConversation(frames),
    wakeTime: typeof session.wakeTime === 'number' ? session.wakeTime : undefined,
    config: record(session.config),
  };
}

export class AgentManager {
  // Whether this venue serves GET /api/v1/agents — flipped on the first 404 so
  // pre-0.4 venues pay the probe once, not one failed GET per read (covia#180).
  private agentsGetSupported = true;

  // Whether this venue serves GET /api/v1/agents/{id}/sse — flipped on a
  // route-missing 404 (covia#394 landed in venue 0.9.7). No version fast-path:
  // versionAtLeast() only resolves major.minor, not the patch precision this
  // needs, so rely purely on the lazy 404 latch (matches UserManager.usersGet).
  private agentSseSupported = true;

  constructor(private venue: AgentManagerVenue) {}

  /** Whether the venue serves `GET /api/v1/agents`: no if a probe already
   *  404'd. No version fast-path — a venue's self-reported version is weaker
   *  evidence than its answer to the request (an embedded venue can report
   *  its host application's version instead of its own; see covia-sdk#36).
   *  Rely purely on the lazy 404 latch, same as UserManager.usersGet. */
  private supportsAgentsGet(): boolean {
    return this.agentsGetSupported;
  }

  /** A job-free agents GET that rejects when the endpoint is unavailable. */
  private async agentsGet<T>(
    path: string,
    params: Record<string, string | boolean | undefined>,
  ): Promise<T> {
    if (this.supportsAgentsGet()) {
      try {
        const qs = new URLSearchParams();
        for (const [k, v] of Object.entries(params)) if (v !== undefined) qs.set(k, String(v));
        const q = qs.toString();
        return await venueJson<T>(
          this.venue,
          `/api/v1/agents${path}${q ? `?${q}` : ''}`,
        );
      } catch (e) {
        if (!(e instanceof NotFoundError)) throw e;
        // Not every 404 means "route missing". GET /agents/{id} 404s for a
        // missing AGENT too ("Agent not found: …"), and latching on that
        // permanently downgraded every later list/info to the job-minting
        // invoke path — one transient bad agent id turned a polling UI into
        // ~1k persisted jobs/hour. Only the bare list route (no per-resource
        // 404 possible) or the distinctive unmapped-endpoint body proves the
        // route is absent; a per-resource 404 propagates to the caller.
        const routeMissing = path === '' || ROUTE_MISSING_404.test(e.message);
        if (!routeMissing) throw e;
        this.agentsGetSupported = false;
      }
    }
    throw new UnsupportedVenueFeatureError('agent reads');
  }

  async create(input: AgentCreateInput): Promise<AgentCreateResult> {
    return this.venue.operations.run<AgentCreateResult>('v/ops/agent/create', input);
  }

  /**
   * Submit a task to an agent.
   *
   * The third argument is either the wait policy alone (the original
   * positional form) or an {@link AgentRequestOptions} object. `wait` is
   * applied here, because the venue's agent:request has no `wait` input and
   * over REST the request Job is the task Job (#112):
   * - `true` / omitted: block until the task finishes and return its result.
   * - `false` (or `0`): return an `{id, status, agentId, sessionId?}`
   *   snapshot of the task Job immediately.
   * - a number: wait up to that many ms; the result if the task finished in
   *   time, otherwise the snapshot. The task keeps running either way — poll
   *   it with `venue.getJob(id)`.
   *
   * The other options (`sessionId`, `responseSchema`, `strict`, `outputPath`,
   * `loads`, `sessionConfig`) go to the venue unchanged; omitted ones are not
   * sent (#124).
   *
   * @throws {UnsupportedVenueFeatureError} when `sessionConfig` is given and
   *   the venue's status shows it predates session settings.
   */
  async request(
    agentId: string,
    input?: unknown,
    options?: boolean | number | AgentRequestOptions,
  ): Promise<AgentRequestResult> {
    const op = 'v/ops/agent/request';
    const { wait, ...venueOptions } = typeof options === 'object' && options !== null ? options : { wait: options };
    if (venueOptions.sessionConfig !== undefined) this.requireSessionSettings();
    const payload: Record<string, unknown> = { agentId, input };
    for (const [k, v] of Object.entries(venueOptions)) if (v !== undefined) payload[k] = v;
    if (wait === undefined || wait === true) {
      return this.venue.operations.run<AgentRequestResult>(op, payload);
    }
    const job = await this.venue.operations.invoke(op, payload);
    if (typeof wait === 'number' && wait > 0) {
      try {
        return (await job.result({ timeout: wait })) as AgentRequestResult;
      } catch (e) {
        if (!(e instanceof CoviaTimeoutError)) throw e;
      }
    }
    const snapshot: AgentRequestResult = { id: job.id, status: String(job.metadata.status ?? ''), agentId };
    if (venueOptions.sessionId !== undefined) snapshot.sessionId = venueOptions.sessionId;
    return snapshot;
  }

  async message(agentId: string, message: unknown): Promise<AgentMessageResult> {
    return this.venue.operations.run<AgentMessageResult>('v/ops/agent/message', { agentId, message });
  }

  /**
   * Send a message to an agent and synchronously await its next response on the session.
   *
   * Session lifecycle:
   * - Omit `sessionId` on the first call — the server mints a new session and returns
   *   its id in the result. Capture it.
   * - Pass the returned `sessionId` on every subsequent call to continue the conversation.
   * - An unknown `sessionId` is rejected (the server will not silently mint one); omit
   *   the field entirely to start a new session.
   *
   * Concurrency: only one chat may be in flight per session. Concurrent calls on the
   * same session are rejected by the venue.
   *
   * Blocking: always blocks until the agent produces its next response on the session.
   * No polling required.
   *
   * `options.sessionConfig` gives the settings of the session this call
   * creates (only when `sessionId` is omitted), such as its own `model`.
   *
   * A session that does not exist, or that the caller is not a party to
   * (covia#741), fails with a `JobFailedError` whose `errorCode` is
   * `ErrorCodes.AGENT_UNKNOWN_SESSION`: start a fresh session.
   *
   * @throws {UnsupportedVenueFeatureError} when `sessionConfig` is given and
   *   the venue's status shows it predates session settings.
   */
  async chat(agentId: string, message: unknown, sessionId?: string, options: AgentChatOptions = {}): Promise<AgentChatResult> {
    const payload: Record<string, unknown> = { agentId, message, sessionId };
    if (options.sessionConfig !== undefined) {
      this.requireSessionSettings();
      payload.sessionConfig = options.sessionConfig;
    }
    return this.venue.operations.run<AgentChatResult>('v/ops/agent/chat', payload);
  }

  /**
   * Change a session's own settings (venue `agent:updateSession`): each key
   * in `set` replaces the session's value, each in `remove` is cleared so the
   * agent's applies again, and the rest are kept. Needs the authority
   * `agents.update` needs. A session of an external agent cannot set the
   * model keys.
   *
   * @throws {UnsupportedVenueFeatureError} on venues before covia 0.13.
   */
  async updateSession(
    agentId: string,
    sessionId: string,
    changes: AgentUpdateSessionChanges,
  ): Promise<AgentUpdateSessionResult> {
    this.requireSessionSettings();
    const payload: Record<string, unknown> = { agentId, sessionId };
    if (changes.set !== undefined) payload.set = changes.set;
    if (changes.remove !== undefined) payload.remove = changes.remove;
    try {
      return await this.venue.operations.run<AgentUpdateSessionResult>(UPDATE_SESSION_OP, payload);
    } catch (e) {
      if (isOperationMissing(e, UPDATE_SESSION_OP)) {
        throw new UnsupportedVenueFeatureError('session settings', SESSION_SETTINGS_UNSUPPORTED);
      }
      throw e;
    }
  }

  /**
   * Refuse session settings on a venue whose status shows it predates them.
   * Such a venue would accept `sessionConfig` and ignore it, so the session
   * would run on the agent's settings with nothing to say so. Venues report
   * `venueVersion` from the release that added session settings (covia
   * 0.13). With no status known, the call goes ahead.
   */
  private requireSessionSettings(): void {
    const status = this.venue.lastKnownStatus;
    if (status && status.venueVersion === undefined) {
      throw new UnsupportedVenueFeatureError('session settings', SESSION_SETTINGS_UNSUPPORTED);
    }
  }

  /**
   * Stop the turn an agent is running in one session (venue
   * `agent:cancelTurn`), without suspending the agent. The request or chat it
   * was answering ends `CANCELLED`, so a pending `chat()` on the session
   * rejects. Text the model had already written stays in the transcript,
   * marked `interrupted`. Messages still queued stay queued.
   *
   * With `toolCallId`, only that running tool call is stopped and the turn
   * carries on. An external agent's calls cannot be stopped one by one.
   *
   * Resolves with `cancelled: false`, not an error, when nothing was running.
   * A chat that is creating its session has not returned the session's id
   * yet: take it from the `cycle:start` event of `agents.events`.
   *
   * @throws {UnsupportedVenueFeatureError} on venues before covia 0.13.
   */
  async cancelTurn(
    agentId: string,
    sessionId: string,
    options: AgentCancelTurnOptions = {},
  ): Promise<AgentCancelTurnResult> {
    const status = this.venue.lastKnownStatus;
    if (status && status.venueVersion === undefined) {
      throw new UnsupportedVenueFeatureError('stopping a turn', CANCEL_TURN_UNSUPPORTED);
    }
    const payload: Record<string, unknown> = { agentId, sessionId };
    if (options.toolCallId !== undefined) payload.toolCallId = options.toolCallId;
    if (options.reason !== undefined) payload.reason = options.reason;
    try {
      return await this.venue.operations.run<AgentCancelTurnResult>(CANCEL_TURN_OP, payload);
    } catch (e) {
      if (isOperationMissing(e, CANCEL_TURN_OP)) {
        throw new UnsupportedVenueFeatureError('stopping a turn', CANCEL_TURN_UNSUPPORTED);
      }
      throw e;
    }
  }

  /**
   * Set (or clear, by omitting `title` / passing an empty string) a
   * session's free-form human-facing title — persisted on the venue in
   * the session's own metadata, visible to every client and party in the
   * session (not a per-browser local override).
   */
  async renameSession(agentId: string, sessionId: string, title?: string): Promise<AgentRenameSessionResult> {
    return this.venue.operations.run<AgentRenameSessionResult>('v/ops/agent/rename-session', { agentId, sessionId, title });
  }

  /**
   * Compact an idle session (#125): replace its visible conversation with one
   * assistant-memory `summary` you write. The replaced history is kept, nested
   * under the compaction record, so the transcript (`getSession().conversation`,
   * `agent.transcript()`) still shows every turn. Later turns append normally.
   * A busy session is refused by the venue, and that error propagates.
   */
  async compactSession(agentId: string, sessionId: string, summary: string): Promise<AgentCompactSessionResult> {
    return this.venue.operations.run<AgentCompactSessionResult>('v/ops/agent/compact-session', { agentId, sessionId, summary });
  }

  /**
   * Reload an idle session's context (#125): clear its cached provider prefix
   * so the next inference rebuilds the system prompt, tools, skill catalog and
   * pinned context from the agent's current configuration and sources. The
   * conversation and loaded context are left exactly as they are. Use it after
   * changing an agent's config when an existing session should pick it up. A
   * busy session is refused by the venue, and that error propagates.
   */
  async reloadContext(agentId: string, sessionId: string): Promise<AgentReloadContextResult> {
    return this.venue.operations.run<AgentReloadContextResult>('v/ops/agent/reload-context', { agentId, sessionId });
  }

  async trigger(agentId: string): Promise<AgentTriggerResult> {
    return this.venue.operations.run<AgentTriggerResult>('v/ops/agent/trigger', { agentId });
  }

  /**
   * List the caller's agents. **Job-free** on covia ≥ 0.4: goes through
   * `GET /api/v1/agents` (covia#180) — synchronous, no Job persisted. Older
   * venues reject rather than silently creating a persisted Job.
   */
  /**
   * The caller's agents. On venues from 0.11 this needs `crud/read` on the
   * caller's `g/`: a restricted token without it gets a `GridError` with
   * `statusCode` 403.
   */
  async list(includeTerminated?: boolean): Promise<AgentListResult> {
    const result = await this.agentsGet<AgentListResult>('', { includeTerminated });
    // GET /api/v1/agents returns bare id strings; the agent:list op returns
    // {agentId, status, tasks} objects. Normalise to objects so consumers see
    // one shape regardless of which transport served the call.
    const raw = (result?.agents ?? []) as Array<string | AgentListResult['agents'][number]>;
    const agents = raw.map((a) => (typeof a === 'string' ? { agentId: a } : a));
    return { agents };
  }

  async delete(agentId: string, remove?: boolean): Promise<AgentDeleteResult> {
    return this.venue.operations.run<AgentDeleteResult>('v/ops/agent/delete', { agentId, remove });
  }

  async suspend(agentId: string): Promise<AgentSuspendResult> {
    return this.venue.operations.run<AgentSuspendResult>('v/ops/agent/suspend', { agentId });
  }

  async resume(agentId: string, autoWake?: boolean): Promise<AgentSuspendResult> {
    return this.venue.operations.run<AgentSuspendResult>('v/ops/agent/resume', { agentId, autoWake });
  }

  async update(input: AgentUpdateInput): Promise<unknown> {
    return this.venue.operations.run('v/ops/agent/update', input);
  }

  async cancelTask(agentId: string, taskId: string): Promise<unknown> {
    return this.venue.operations.run('v/ops/agent/cancel-task', { agentId, taskId });
  }

  /** Agent info. **Job-free** on covia ≥ 0.4 (`GET /api/v1/agents/{id}`,
   *  covia#180); older venues require an explicit compatibility opt-in. */
  async info(agentId: string): Promise<AgentInfoResult> {
    return this.agentsGet<AgentInfoResult>(`/${encodeURIComponent(agentId)}`, {});
  }

  /**
   * Stream this agent's run-loop events (run/cycle boundaries, inferences,
   * tool calls, status changes) from the venue's live tap (covia#394,
   * venue ≥ 0.9.7). Narrow to one session with `sessionId`; omit owner-only
   * tool input/result and appended-turn detail with `detail: false`. Pass
   * `signal` to abort — reader cancellation on abort or early exit is
   * handled by `parseSSEStream` (covia-sdk#30).
   * @throws {UnsupportedVenueFeatureError} on venues before 0.9.7.
   */
  async *events(
    agentId: string,
    options: { sessionId?: string; detail?: boolean; signal?: AbortSignal } = {},
  ): AsyncGenerator<AgentEvent> {
    if (!this.agentSseSupported) throw new UnsupportedVenueFeatureError('agent event stream');

    const qs = new URLSearchParams();
    if (options.sessionId !== undefined) qs.set('sessionId', options.sessionId);
    if (options.detail !== undefined) qs.set('detail', String(options.detail));
    const q = qs.toString();

    let response: Response;
    try {
      response = await venueStream(
        this.venue,
        `/api/v1/agents/${encodeURIComponent(agentId)}/sse${q ? `?${q}` : ''}`,
        { headers: { 'Accept': 'text/event-stream' }, signal: options.signal },
      );
    } catch (e) {
      if (!(e instanceof NotFoundError)) throw e;
      // Every call here targets one specific agent id — there is no bare
      // "list" route, so any 404 that isn't the distinctive unmapped-route
      // body is a genuine "Agent not found" and must propagate untouched,
      // never latch (see agentsGet / covia#180 for why a per-resource 404
      // must not be mistaken for a missing route).
      if (!ROUTE_MISSING_404.test(e.message)) throw e;
      this.agentSseSupported = false;
      throw new UnsupportedVenueFeatureError('agent event stream');
    }

    for await (const evt of parseSSEStream(response, { signal: options.signal })) {
      yield evt.json() as AgentEvent;
    }
  }

  /**
   * Page an agent's sessions directly from `g/<agentId>/sessions`.
   * This is a job-free Values read; session adapter-specific fields remain
   * available on each record's `value` while common runtime fields are typed.
   */
  async listSessions(agentId: string, options: AgentSessionListOptions = {}): Promise<AgentSessionPage> {
    const path = `g/${agentId}/sessions`;
    // Ascending is the index's own order and stays the default: this method
    // predates `order`, and silently re-ordering an existing caller's pages
    // would be a worse surprise than an explicit opt-in.
    if ((options.order ?? 'asc') === 'asc') {
      return this._sessionPage(path, await this.venue.workspace.slice(
        path, options.offset, options.limit,
      ), options.offset ?? 0, options.limit);
    }

    // Newest-first counts back from the end, so the window needs the total
    // first; the slice's own count is authoritative and re-places it once if
    // sessions were minted in between.
    const offset = Math.max(0, options.offset ?? 0);
    const limit = options.limit;
    const guess = (await this.venue.workspace.count(path)).count ?? 0;
    if (limit === 0) return { items: [], total: guess, offset, limit: 0 };

    const read = async (total: number) => {
      const [start, end] = descWindow(total, offset, limit ?? total);
      return end > start
        ? this.venue.workspace.slice(path, start, end - start)
        : { exists: true, values: [], count: total, offset: start } as WorkspaceSliceResult;
    };
    let result = await read(guess);
    const total = result.count ?? guess;
    if (total !== guess) result = await read(total);

    const page = this._sessionPage(path, result, offset, limit);
    page.items.reverse();
    return page;
  }

  /** Shape a `{key, value}` session slice into a page. */
  private _sessionPage(
    _path: string, result: WorkspaceSliceResult, offset: number, limit?: number,
  ): AgentSessionPage {
    const sessions = (result.values ?? []).flatMap((entry) => {
      const pair = record(entry);
      if (!pair || typeof pair.key !== 'string') return [];
      return [sessionRecord(pair.key, pair.value)];
    });
    return {
      items: sessions,
      total: result.count ?? sessions.length,
      offset,
      limit: limit ?? sessions.length,
    };
  }

  /**
   * Read one agent session directly from the workspace Values surface. A
   * session that does not exist is `AgentSessionNotFoundError`, including a
   * session id that is not hex, which venues from 0.11 refuse with 400.
   */
  async getSession(agentId: string, sessionId: string): Promise<AgentSession> {
    const path = `g/${agentId}/sessions/${sessionId}`;
    let result: WorkspaceReadResult;
    try {
      result = await this.venue.workspace.read(path);
    } catch (error) {
      if (error instanceof GridError && error.statusCode === 400 && !isHexId(sessionId)) {
        throw new AgentSessionNotFoundError(agentId, sessionId);
      }
      throw error;
    }
    if (!result.exists) {
      throw new AgentSessionNotFoundError(agentId, sessionId);
    }
    // A session over the venue's single-read cap answers {exists:true,
    // truncated:true} with `value` withheld — it is present, not missing.
    // Assemble it from per-field reads (frames/pending are the growing parts).
    if (result.truncated) {
      return this._readLargeSession(path, sessionId);
    }
    if (result.value === undefined || result.value === null) {
      throw new AgentSessionNotFoundError(agentId, sessionId);
    }
    return sessionRecord(sessionId, result.value);
  }

  private async _readLargeSession(path: string, sessionId: string): Promise<AgentSession> {
    const [meta, wakeTime, config, pending, frames] = await Promise.all([
      this.venue.workspace.read(`${path}/meta`),
      this.venue.workspace.read(`${path}/wakeTime`),
      this.venue.workspace.read(`${path}/config`),
      sliceAll(this.venue.workspace, `${path}/pending`),
      sliceAll(this.venue.workspace, `${path}/frames`),
    ]);
    return sessionRecord(sessionId, {
      meta: meta.exists ? (meta.value as unknown) : undefined,
      wakeTime: wakeTime.exists ? (wakeTime.value as unknown) : undefined,
      config: config.exists ? (config.value as unknown) : undefined,
      pending,
      frames,
    });
  }

  async fork(input: AgentForkInput): Promise<AgentForkResult> {
    return this.venue.operations.run<AgentForkResult>('v/ops/agent/fork', input);
  }

  async context(agentId: string, task?: unknown): Promise<string> {
    return this.venue.operations.run<string>('v/ops/agent/context', { agentId, task });
  }

  async completeTask(result?: unknown): Promise<AgentCompleteTaskResult> {
    return this.venue.operations.run<AgentCompleteTaskResult>('v/ops/agent/complete-task', { result });
  }

  async failTask(error: string): Promise<AgentFailTaskResult> {
    return this.venue.operations.run<AgentFailTaskResult>('v/ops/agent/fail-task', { error });
  }
}
