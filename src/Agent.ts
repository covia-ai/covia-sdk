import {
  AgentCancelTurnOptions,
  AgentCancelTurnResult,
  AgentCompactSessionResult,
  AgentReloadContextResult,
  AgentRequestOptions,
  AgentRequestResult,
  AgentMessageResult,
  AgentChatOptions,
  AgentChatResult,
  AgentEvent,
  AgentUpdateSessionChanges,
  AgentUpdateSessionResult,
  AgentTriggerResult,
  AgentSuspendResult,
  AgentUpdateInput,
  AgentInfoResult,
  AgentForkInput,
  AgentForkResult,
  AgentDeleteResult,
  AgentSessionListOptions,
  AgentSessionPage,
  AgentSession,
  AgentSessionMessage,
  VenueInterface,
  CoviaError,
} from './types';

/** Minimal interface for the agent operations Agent needs from the venue's AgentManager. */
interface AgentOps {
  request(agentId: string, input?: unknown, options?: boolean | number | AgentRequestOptions): Promise<AgentRequestResult>;
  message(agentId: string, message: unknown): Promise<AgentMessageResult>;
  chat(agentId: string, message: unknown, sessionId?: string, options?: AgentChatOptions): Promise<AgentChatResult>;
  updateSession(agentId: string, sessionId: string, changes: AgentUpdateSessionChanges): Promise<AgentUpdateSessionResult>;
  cancelTurn(agentId: string, sessionId: string, options?: AgentCancelTurnOptions): Promise<AgentCancelTurnResult>;
  trigger(agentId: string): Promise<AgentTriggerResult>;
  suspend(agentId: string): Promise<AgentSuspendResult>;
  resume(agentId: string, autoWake?: boolean): Promise<AgentSuspendResult>;
  update(input: AgentUpdateInput): Promise<unknown>;
  cancelTask(agentId: string, taskId: string): Promise<unknown>;
  info(agentId: string): Promise<AgentInfoResult>;
  fork(input: AgentForkInput): Promise<AgentForkResult>;
  context(agentId: string, task?: unknown): Promise<string>;
  delete(agentId: string, remove?: boolean): Promise<AgentDeleteResult>;
  listSessions(agentId: string, options?: AgentSessionListOptions): Promise<AgentSessionPage>;
  getSession(agentId: string, sessionId: string): Promise<AgentSession>;
  compactSession(agentId: string, sessionId: string, summary: string): Promise<AgentCompactSessionResult>;
  reloadContext(agentId: string, sessionId: string): Promise<AgentReloadContextResult>;
  events(agentId: string, options?: { sessionId?: string; detail?: boolean; signal?: AbortSignal }): AsyncGenerator<AgentEvent>;
}

export class Agent {
  public readonly id: string;
  public readonly venue: VenueInterface;
  private _agents: AgentOps;

  constructor(id: string, venue: VenueInterface) {
    this.id = id;
    this.venue = venue;
    this._agents = (venue as unknown as { agents: AgentOps }).agents;
  }

  /** Submit a task to this agent. See `AgentManager.request` for `options`. */
  async request(input?: unknown, options?: boolean | number | AgentRequestOptions): Promise<AgentRequestResult> {
    return this._agents.request(this.id, input, options);
  }

  async message(message: unknown): Promise<AgentMessageResult> {
    return this._agents.message(this.id, message);
  }

  /** Chat with this agent. See `AgentManager.chat` for `options`. */
  async chat(message: unknown, sessionId?: string, options?: AgentChatOptions): Promise<AgentChatResult> {
    return options === undefined
      ? this._agents.chat(this.id, message, sessionId)
      : this._agents.chat(this.id, message, sessionId, options);
  }

  /**
   * Create a ChatSession bound to this agent.
   * @param sessionId - Optional session ID to resume an existing session
   * @param options - `sessionConfig` for the session the first message
   *   creates; ignored when resuming an existing session
   */
  chatSession(sessionId?: string, options?: AgentChatOptions): ChatSession {
    return new ChatSession(this, sessionId, options);
  }

  /** Change one of this agent's sessions' own settings. See `AgentManager.updateSession`. */
  async updateSession(sessionId: string, changes: AgentUpdateSessionChanges): Promise<AgentUpdateSessionResult> {
    return this._agents.updateSession(this.id, sessionId, changes);
  }

  /** Stop the turn running in one of this agent's sessions. See `AgentManager.cancelTurn`. */
  async cancelTurn(sessionId: string, options?: AgentCancelTurnOptions): Promise<AgentCancelTurnResult> {
    return this._agents.cancelTurn(this.id, sessionId, options);
  }

  async trigger(): Promise<AgentTriggerResult> {
    return this._agents.trigger(this.id);
  }

  async suspend(): Promise<AgentSuspendResult> {
    return this._agents.suspend(this.id);
  }

  async resume(autoWake?: boolean): Promise<AgentSuspendResult> {
    return this._agents.resume(this.id, autoWake);
  }

  async update(options: { config?: Record<string, unknown>; state?: Record<string, unknown> }): Promise<unknown> {
    return this._agents.update({ agentId: this.id, ...options });
  }

  async cancelTask(taskId: string): Promise<unknown> {
    return this._agents.cancelTask(this.id, taskId);
  }

  async info(): Promise<AgentInfoResult> {
    return this._agents.info(this.id);
  }

  /** Page this agent's sessions through the job-free workspace Values API. */
  async listSessions(options?: AgentSessionListOptions): Promise<AgentSessionPage> {
    return this._agents.listSessions(this.id, options);
  }

  /** Read one session through the job-free workspace Values API. */
  async getSession(sessionId: string): Promise<AgentSession> {
    return this._agents.getSession(this.id, sessionId);
  }

  /**
   * One session's transcript — its turns in order, with compacted segments
   * expanded back into the turns they archived.
   *
   * Shorthand for `getSession(sessionId)` when only the conversation is wanted.
   */
  async transcript(sessionId: string): Promise<AgentSessionMessage[]> {
    return (await this._agents.getSession(this.id, sessionId)).conversation;
  }

  /** Compact one of this agent's idle sessions. See `AgentManager.compactSession`. */
  async compactSession(sessionId: string, summary: string): Promise<AgentCompactSessionResult> {
    return this._agents.compactSession(this.id, sessionId, summary);
  }

  /** Reload one of this agent's idle sessions' context. See `AgentManager.reloadContext`. */
  async reloadContext(sessionId: string): Promise<AgentReloadContextResult> {
    return this._agents.reloadContext(this.id, sessionId);
  }

  /** Stream this agent's run-loop events. See `AgentManager.events`. */
  async *events(options?: { sessionId?: string; detail?: boolean; signal?: AbortSignal }): AsyncGenerator<AgentEvent> {
    yield* this._agents.events(this.id, options);
  }

  /**
   * Fork this agent into a new agent.
   * @param agentId - ID for the new forked agent
   * @param options - Fork options
   * @returns A new Agent instance for the forked agent
   */
  async fork(agentId: string, options?: { config?: Record<string, unknown>; includeTimeline?: boolean }): Promise<Agent> {
    await this._agents.fork({ sourceId: this.id, agentId, ...options });
    return new Agent(agentId, this.venue);
  }

  async context(task?: unknown): Promise<string> {
    return this._agents.context(this.id, task);
  }

  async delete(remove?: boolean): Promise<AgentDeleteResult> {
    return this._agents.delete(this.id, remove);
  }
}

export class ChatSession {
  public readonly agent: Agent;
  private _sessionId: string | undefined;
  private _createOptions: AgentChatOptions | undefined;

  constructor(agent: Agent, sessionId?: string, options?: AgentChatOptions) {
    this.agent = agent;
    this._sessionId = sessionId;
    // Settings apply only to a session this object creates.
    this._createOptions = sessionId === undefined ? options : undefined;
  }

  /** The session ID, or undefined if no message has been sent yet and no ID was provided. */
  get sessionId(): string | undefined {
    return this._sessionId;
  }

  /**
   * Send a message on this session.
   * On the first call (when no sessionId is set), the server mints a new session.
   * The returned sessionId is captured and reused for all subsequent calls.
   */
  async send(message: unknown): Promise<AgentChatResult> {
    const result = this._sessionId === undefined && this._createOptions !== undefined
      ? await this.agent.chat(message, undefined, this._createOptions)
      : await this.agent.chat(message, this._sessionId);
    this._sessionId = result.sessionId;
    this._createOptions = undefined;
    return result;
  }

  /** Change this session's own settings. See `AgentManager.updateSession`. */
  async updateSettings(changes: AgentUpdateSessionChanges): Promise<AgentUpdateSessionResult> {
    return this.agent.updateSession(this.requireSessionId(), changes);
  }

  /** Stop the turn running in this session. See `AgentManager.cancelTurn`. */
  async cancelTurn(options?: AgentCancelTurnOptions): Promise<AgentCancelTurnResult> {
    return this.agent.cancelTurn(this.requireSessionId(), options);
  }

  /** Compact this session. See `AgentManager.compactSession`. */
  async compact(summary: string): Promise<AgentCompactSessionResult> {
    return this.agent.compactSession(this.requireSessionId(), summary);
  }

  /** Reload this session's context. See `AgentManager.reloadContext`. */
  async reloadContext(): Promise<AgentReloadContextResult> {
    return this.agent.reloadContext(this.requireSessionId());
  }

  private requireSessionId(): string {
    if (this._sessionId === undefined) {
      throw new CoviaError('This chat session has no id yet: send a message first, or construct it with an existing session id');
    }
    return this._sessionId;
  }
}
