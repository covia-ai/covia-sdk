import { AgentManager } from '../AgentManager';
import { AgentEvent, AgentSessionNotFoundError, CoviaTimeoutError, GridError, JobFailedError, StatusData, UnsupportedVenueFeatureError } from '../types';

// list/info are job-free GETs to /api/v1/agents (covia #180); everything else
// stays on the invoke/job path. Fetch is mocked for the GET surface,
// operations.run for mutations. Unsupported reads reject without minting jobs.
const mockFetch = jest.fn();
global.fetch = mockFetch as any;

function createMockVenue() {
  return {
    baseUrl: 'https://venue.example',
    venueId: 'did:key:zVenue',
    auth: { apply: jest.fn((h: Record<string, string>) => { h['Authorization'] = 'Bearer tok'; }) },
    operations: { run: jest.fn().mockResolvedValue({}), invoke: jest.fn() },
    workspace: {
      read: jest.fn().mockResolvedValue({ exists: false }),
      slice: jest.fn().mockResolvedValue({ exists: true, values: [], count: 0, offset: 0 }),
      count: jest.fn().mockResolvedValue({ exists: true, count: 0 }),
    },
  };
}

function okJson(data: any) {
  mockFetch.mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve(data) });
}

describe('AgentManager', () => {
  let venue: ReturnType<typeof createMockVenue>;
  let agents: AgentManager;

  beforeEach(() => {
    mockFetch.mockReset();
    venue = createMockVenue();
    agents = new AgentManager(venue);
  });

  it('preserves current create/fork responses and advisories', async () => {
    const created = { agentId: 'a', status: 'SLEEPING', warnings: ['check tools'] };
    const forked = { agentId: 'b', address: 'g/b', status: 'SLEEPING', forkedFrom: 'a' };
    venue.operations.run.mockResolvedValueOnce(created).mockResolvedValueOnce(forked);
    expect(await agents.create({ agentId: 'a' })).toEqual(created);
    expect(await agents.fork({ sourceId: 'a', agentId: 'b' })).toEqual(forked);
  });

  it('create calls v/ops/agent/create', async () => {
    await agents.create({ agentId: 'a1', config: { op: 'test:echo' } });
    expect(venue.operations.run).toHaveBeenCalledWith('v/ops/agent/create', { agentId: 'a1', config: { op: 'test:echo' } });
  });

  it('request blocks on v/ops/agent/request by default and with wait=true', async () => {
    venue.operations.run.mockResolvedValue({ answer: 42 });
    expect(await agents.request('a1', { prompt: 'hi' })).toEqual({ answer: 42 });
    expect(await agents.request('a1', { prompt: 'hi' }, true)).toEqual({ answer: 42 });
    // The venue's agent:request has no `wait` input — it must not be sent.
    expect(venue.operations.run).toHaveBeenNthCalledWith(1, 'v/ops/agent/request', { agentId: 'a1', input: { prompt: 'hi' } });
    expect(venue.operations.run).toHaveBeenNthCalledWith(2, 'v/ops/agent/request', { agentId: 'a1', input: { prompt: 'hi' } });
    expect(venue.operations.invoke).not.toHaveBeenCalled();
  });

  describe('request without blocking (#112)', () => {
    function mockJob(result: jest.Mock = jest.fn()) {
      const job = { id: 'job1', metadata: { id: 'job1', status: 'STARTED' }, result };
      venue.operations.invoke.mockResolvedValue(job);
      return job;
    }

    it('wait=false invokes and returns the task snapshot without waiting', async () => {
      const job = mockJob();
      expect(await agents.request('a1', { task: 'go' }, false)).toEqual({ id: 'job1', status: 'STARTED', agentId: 'a1' });
      expect(venue.operations.invoke).toHaveBeenCalledWith('v/ops/agent/request', { agentId: 'a1', input: { task: 'go' } });
      expect(job.result).not.toHaveBeenCalled();
      expect(venue.operations.run).not.toHaveBeenCalled();
    });

    it('wait=0 behaves as wait=false', async () => {
      const job = mockJob();
      expect(await agents.request('a1', { task: 'go' }, 0)).toEqual({ id: 'job1', status: 'STARTED', agentId: 'a1' });
      expect(job.result).not.toHaveBeenCalled();
    });

    it('wait=<ms> returns the result when the task finishes in time', async () => {
      const job = mockJob(jest.fn().mockResolvedValue({ answer: 42 }));
      expect(await agents.request('a1', { task: 'go' }, 2000)).toEqual({ answer: 42 });
      expect(job.result).toHaveBeenCalledWith({ timeout: 2000 });
    });

    it('wait=<ms> returns the snapshot when the task outlives the wait', async () => {
      mockJob(jest.fn().mockRejectedValue(new CoviaTimeoutError('slow')));
      expect(await agents.request('a1', { task: 'go' }, 2000)).toEqual({ id: 'job1', status: 'STARTED', agentId: 'a1' });
    });

    it('wait=<ms> propagates a task failure', async () => {
      const failure = new JobFailedError({ id: 'job1', status: 'FAILED' as any, error: 'boom' });
      mockJob(jest.fn().mockRejectedValue(failure));
      await expect(agents.request('a1', { task: 'go' }, 2000)).rejects.toBe(failure);
    });
  });

  describe('request options (#124)', () => {
    const opts = {
      sessionId: '0xabc',
      responseSchema: { type: 'object' },
      strict: true,
      outputPath: 'w/pipeline/run1',
      loads: { brief: 'notes' },
    };

    it('sends each option to the venue unchanged and never sends wait', async () => {
      await agents.request('a1', { task: 'go' }, opts);
      expect(venue.operations.run).toHaveBeenCalledWith('v/ops/agent/request', { agentId: 'a1', input: { task: 'go' }, ...opts });
    });

    it('omits options that are not set', async () => {
      await agents.request('a1', { task: 'go' }, { sessionId: '0xabc', strict: undefined });
      expect(venue.operations.run).toHaveBeenCalledWith('v/ops/agent/request', { agentId: 'a1', input: { task: 'go' }, sessionId: '0xabc' });
    });

    it('applies wait from the options object and carries options on invoke', async () => {
      const job = { id: 'job1', metadata: { id: 'job1', status: 'STARTED' }, result: jest.fn() };
      venue.operations.invoke.mockResolvedValue(job);
      expect(await agents.request('a1', { task: 'go' }, { wait: false, sessionId: '0xabc', outputPath: 't/out' }))
        .toEqual({ id: 'job1', status: 'STARTED', agentId: 'a1', sessionId: '0xabc' });
      expect(venue.operations.invoke).toHaveBeenCalledWith('v/ops/agent/request', { agentId: 'a1', input: { task: 'go' }, sessionId: '0xabc', outputPath: 't/out' });
      expect(job.result).not.toHaveBeenCalled();
      expect(venue.operations.run).not.toHaveBeenCalled();
    });

    it('{ wait: true } and {} block like the default', async () => {
      await agents.request('a1', { task: 'go' }, { wait: true });
      await agents.request('a1', { task: 'go' }, {});
      expect(venue.operations.run).toHaveBeenCalledTimes(2);
      expect(venue.operations.invoke).not.toHaveBeenCalled();
    });
  });

  it('compactSession calls v/ops/agent/compact-session (#125)', async () => {
    venue.operations.run.mockResolvedValueOnce({ agentId: 'a1', address: 'addr', sessionId: 's1', compacted: true, archivedTurns: 4, turnCount: 4 });
    const r = await agents.compactSession('a1', 's1', 'we agreed on X');
    expect(venue.operations.run).toHaveBeenCalledWith('v/ops/agent/compact-session', { agentId: 'a1', sessionId: 's1', summary: 'we agreed on X' });
    expect(r.archivedTurns).toBe(4);
  });

  it('reloadContext calls v/ops/agent/reload-context (#125)', async () => {
    venue.operations.run.mockResolvedValueOnce({ agentId: 'a1', address: 'addr', sessionId: 's1', reloaded: true, frames: 1 });
    const r = await agents.reloadContext('a1', 's1');
    expect(venue.operations.run).toHaveBeenCalledWith('v/ops/agent/reload-context', { agentId: 'a1', sessionId: 's1' });
    expect(r.reloaded).toBe(true);
  });

  it('propagates the venue refusing to compact a busy session (#125)', async () => {
    const busy = new Error('Session is busy');
    venue.operations.run.mockRejectedValueOnce(busy);
    await expect(agents.compactSession('a1', 's1', 'x')).rejects.toBe(busy);
  });

  it('message calls v/ops/agent/message', async () => {
    await agents.message('a1', { text: 'hello' });
    expect(venue.operations.run).toHaveBeenCalledWith('v/ops/agent/message', { agentId: 'a1', message: { text: 'hello' } });
  });

  it('chat calls v/ops/agent/chat without sessionId on first call', async () => {
    await agents.chat('a1', 'hello');
    expect(venue.operations.run).toHaveBeenCalledWith('v/ops/agent/chat', { agentId: 'a1', message: 'hello', sessionId: undefined });
  });

  it('chat passes sessionId when continuing a session', async () => {
    await agents.chat('a1', 'follow up', 'deadbeef');
    expect(venue.operations.run).toHaveBeenCalledWith('v/ops/agent/chat', { agentId: 'a1', message: 'follow up', sessionId: 'deadbeef' });
  });

  it('chat passes structured message payloads through unchanged', async () => {
    await agents.chat('a1', { kind: 'tool-result', data: [1, 2, 3] }, 'sid-1');
    expect(venue.operations.run).toHaveBeenCalledWith('v/ops/agent/chat', { agentId: 'a1', message: { kind: 'tool-result', data: [1, 2, 3] }, sessionId: 'sid-1' });
  });

  it('trigger calls v/ops/agent/trigger', async () => {
    await agents.trigger('a1');
    expect(venue.operations.run).toHaveBeenCalledWith('v/ops/agent/trigger', { agentId: 'a1' });
  });

  it('list GETs /api/v1/agents (no job) and binds auth', async () => {
    okJson({ agents: ['a1'] });
    const r = await agents.list(true) as any;
    expect(venue.operations.run).not.toHaveBeenCalled();            // NOT the job path
    const u = new URL(String(mockFetch.mock.calls[0][0]));
    expect(u.pathname).toBe('/api/v1/agents');
    expect(u.searchParams.get('includeTerminated')).toBe('true');
    expect(mockFetch.mock.calls[0][1].headers.Authorization).toBe('Bearer tok');
    expect(r.agents).toEqual([{ agentId: 'a1' }]); // bare ids normalised to objects
  });

  it('list omits undefined params and rejects without invoking on a route 404', async () => {
    okJson({ agents: [] });
    await agents.list();
    const u = new URL(String(mockFetch.mock.calls[0][0]));
    expect(u.searchParams.get('includeTerminated')).toBeNull();

    // Old venue: the GET 404s once and the manager remembers it.
    mockFetch.mockResolvedValueOnce({ ok: false, status: 404,
      json: () => Promise.resolve({ error: 'not found' }), text: () => Promise.resolve('not found') });
    await expect(agents.list(true)).rejects.toBeInstanceOf(UnsupportedVenueFeatureError);
    expect(venue.operations.run).not.toHaveBeenCalled();
    // Subsequent calls skip the probe entirely.
    await expect(agents.list()).rejects.toBeInstanceOf(UnsupportedVenueFeatureError);
    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(venue.operations.run).not.toHaveBeenCalled();
  });

  it('list normalises the GET route\'s bare id strings to {agentId} objects', async () => {
    // GET /api/v1/agents returns ["a1", ...]; the invoke op returns enriched
    // objects. Consumers must always see objects.
    okJson({ agents: ['a1', 'a2'] });
    const result = await agents.list();
    expect(result.agents).toEqual([{ agentId: 'a1' }, { agentId: 'a2' }]);
  });

  it('list passes enriched object entries through unchanged', async () => {
    okJson({ agents: [{ agentId: 'a1', status: 'SLEEPING', tasks: 2 }] });
    const result = await agents.list();
    expect(result.agents).toEqual([{ agentId: 'a1', status: 'SLEEPING', tasks: 2 }]);
  });

  it('info on a MISSING AGENT propagates the 404 — no invoke fallback, no latch', async () => {
    // Regression: this 404 used to be read as "venue lacks the GET routes",
    // permanently downgrading every later list/info to the job-minting invoke
    // path (~1k persisted jobs/hour from a 3s polling UI).
    mockFetch.mockResolvedValueOnce({ ok: false, status: 404,
      json: () => Promise.resolve({ error: 'Agent not found: ghost' }),
      text: () => Promise.resolve('Agent not found: ghost') });
    await expect(agents.info('ghost')).rejects.toThrow('Agent not found: ghost');
    expect(venue.operations.run).not.toHaveBeenCalled();

    // The GET surface stays trusted: the next list still goes job-free.
    okJson({ agents: [] });
    await agents.list();
    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(venue.operations.run).not.toHaveBeenCalled();
  });

  it('info on a pre-0.4 venue rejects without invoking and latches', async () => {
    mockFetch.mockResolvedValueOnce({ ok: false, status: 404,
      json: () => Promise.resolve({ error: 'Endpoint GET /api/v1/agents/a1 not found' }),
      text: () => Promise.resolve('Endpoint GET /api/v1/agents/a1 not found') });
    await expect(agents.info('a1')).rejects.toBeInstanceOf(UnsupportedVenueFeatureError);
    expect(venue.operations.run).not.toHaveBeenCalled();

    await expect(agents.list()).rejects.toBeInstanceOf(UnsupportedVenueFeatureError);
    expect(mockFetch).toHaveBeenCalledTimes(1); // latched — no further GET probes
    expect(venue.operations.run).not.toHaveBeenCalled();
  });

  it('delete calls v/ops/agent/delete', async () => {
    await agents.delete('a1', true);
    expect(venue.operations.run).toHaveBeenCalledWith('v/ops/agent/delete', { agentId: 'a1', remove: true });
  });

  it('suspend calls v/ops/agent/suspend', async () => {
    await agents.suspend('a1');
    expect(venue.operations.run).toHaveBeenCalledWith('v/ops/agent/suspend', { agentId: 'a1' });
  });

  it('resume calls v/ops/agent/resume', async () => {
    await agents.resume('a1', false);
    expect(venue.operations.run).toHaveBeenCalledWith('v/ops/agent/resume', { agentId: 'a1', autoWake: false });
  });

  it('renameSession calls v/ops/agent/rename-session', async () => {
    await agents.renameSession('a1', 'sess-1', 'Planning the launch');
    expect(venue.operations.run).toHaveBeenCalledWith('v/ops/agent/rename-session', {
      agentId: 'a1', sessionId: 'sess-1', title: 'Planning the launch',
    });
  });

  it('renameSession omits title to clear it', async () => {
    await agents.renameSession('a1', 'sess-1');
    expect(venue.operations.run).toHaveBeenCalledWith('v/ops/agent/rename-session', {
      agentId: 'a1', sessionId: 'sess-1', title: undefined,
    });
  });

  it('update calls v/ops/agent/update', async () => {
    await agents.update({ agentId: 'a1', state: { counter: 5 } });
    expect(venue.operations.run).toHaveBeenCalledWith('v/ops/agent/update', { agentId: 'a1', state: { counter: 5 } });
  });

  it('cancelTask calls v/ops/agent/cancel-task', async () => {
    await agents.cancelTask('a1', 'task-42');
    expect(venue.operations.run).toHaveBeenCalledWith('v/ops/agent/cancel-task', { agentId: 'a1', taskId: 'task-42' });
  });

  it('info GETs /api/v1/agents/{id} (no job)', async () => {
    okJson({ agentId: 'a1', status: 'SLEEPING' });
    const r = await agents.info('a1') as any;
    expect(venue.operations.run).not.toHaveBeenCalled();
    const u = new URL(String(mockFetch.mock.calls[0][0]));
    expect(u.pathname).toBe('/api/v1/agents/a1');
    expect(r.agentId).toBe('a1');
  });

  it('a low/wrong self-reported version does not block the GET probe (covia-sdk#36)', async () => {
    // An embedded venue can report its host application's version instead
    // of its own — trusting that would permanently refuse a route that
    // actually works fine. The route's own answer decides, not the version.
    (venue as any).lastKnownStatus = { version: '0.3.0' };
    okJson({ agentId: 'a1', status: 'SLEEPING' });
    await agents.info('a1');
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(venue.operations.run).not.toHaveBeenCalled();
  });

  it('lists typed sessions through the job-free workspace surface', async () => {
    venue.workspace.slice.mockResolvedValue({
      exists: true,
      count: 3,
      offset: 1,
      values: [{
        key: 'sess-1',
        value: {
          meta: { title: 'Planning', turns: 2 },
          pending: [{ message: 'next' }],
          frames: [{ conversation: [] }],
          wakeTime: 1750000000000,
        },
      }],
    });

    const result = await agents.listSessions('a1', { offset: 1, limit: 1 });

    expect(venue.workspace.slice).toHaveBeenCalledWith('g/a1/sessions', 1, 1);
    expect(venue.operations.run).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      total: 3,
      offset: 1,
      limit: 1,
      items: [{
        id: 'sess-1',
        metadata: { title: 'Planning', turns: 2 },
        pending: [{ message: 'next' }],
        wakeTime: 1750000000000,
      }],
    });
  });

  it('gets one session job-free and throws a typed error when absent', async () => {
    venue.workspace.read
      .mockResolvedValueOnce({ exists: true, value: { meta: { title: 'One' }, pending: [] } })
      .mockResolvedValueOnce({ exists: false });

    await expect(agents.getSession('a1', 'sess-1')).resolves.toMatchObject({
      id: 'sess-1', metadata: { title: 'One' }, pending: [], frames: [],
    });
    await expect(agents.getSession('a1', 'missing')).rejects.toBeInstanceOf(AgentSessionNotFoundError);
    expect(venue.workspace.read.mock.calls).toEqual([
      ['g/a1/sessions/sess-1'],
      ['g/a1/sessions/missing'],
    ]);
    expect(venue.operations.run).not.toHaveBeenCalled();
  });

  // Venue 0.11 refuses a session id that is not hex with 400 (covia-sdk#133).
  it('reports a non-hex session id the venue refuses as not found', async () => {
    venue.workspace.read.mockRejectedValueOnce(new GridError(400, 'A path names no place'));
    await expect(agents.getSession('a1', 'not-hex')).rejects.toBeInstanceOf(AgentSessionNotFoundError);
  });

  it('keeps a 400 for a hex session id as the venue\'s own error', async () => {
    venue.workspace.read.mockRejectedValueOnce(new GridError(400, 'Something else'));
    const error = (await agents.getSession('a1', 'abcdef01').catch((e: unknown) => e)) as GridError;
    expect(error).toBeInstanceOf(GridError);
    expect(error).not.toBeInstanceOf(AgentSessionNotFoundError);
  });

  it('surfaces a listing refused for want of crud/read as a 403 GridError', async () => {
    mockFetch.mockResolvedValueOnce({ ok: false, status: 403,
      json: () => Promise.resolve({ error: 'Access denied' }), text: () => Promise.resolve('Access denied') });
    const error = (await agents.list().catch((e: unknown) => e)) as GridError;
    expect(error).toBeInstanceOf(GridError);
    expect(error.statusCode).toBe(403);
    expect(venue.operations.run).not.toHaveBeenCalled();
  });

  it('assembles a truncated session from per-field reads instead of reporting not-found', async () => {
    // A session over the venue's single-read cap answers {exists, truncated}
    // with the value withheld — it exists and must not surface as missing.
    venue.workspace.read.mockImplementation((path: string) => {
      if (path === 'g/a1/sessions/big') {
        return Promise.resolve({ exists: true, truncated: true, type: 'Map', valueBytes: 2_000_000 });
      }
      if (path === 'g/a1/sessions/big/meta') {
        return Promise.resolve({ exists: true, value: { title: 'Big' } });
      }
      if (path === 'g/a1/sessions/big/wakeTime') {
        return Promise.resolve({ exists: true, value: 1234 });
      }
      if (path === 'g/a1/sessions/big/config') {
        return Promise.resolve({ exists: true, value: { model: 'm' } });
      }
      return Promise.resolve({ exists: false });
    });
    venue.workspace.slice.mockImplementation((path: string) => {
      if (path === 'g/a1/sessions/big/frames') {
        return Promise.resolve({ exists: true, count: 2, offset: 0, values: [{ n: 1 }, { n: 2 }] });
      }
      return Promise.resolve({ exists: false });
    });

    await expect(agents.getSession('a1', 'big')).resolves.toMatchObject({
      id: 'big',
      metadata: { title: 'Big' },
      wakeTime: 1234,
      config: { model: 'm' },
      pending: [],
      frames: [{ n: 1 }, { n: 2 }],
    });
    expect(venue.operations.run).not.toHaveBeenCalled();
  });

  it('fork calls v/ops/agent/fork', async () => {
    await agents.fork({ sourceId: 'a1', agentId: 'a2', includeTimeline: true });
    expect(venue.operations.run).toHaveBeenCalledWith('v/ops/agent/fork', { sourceId: 'a1', agentId: 'a2', includeTimeline: true });
  });

  it('context calls v/ops/agent/context', async () => {
    await agents.context('a1', { goal: 'test' });
    expect(venue.operations.run).toHaveBeenCalledWith('v/ops/agent/context', { agentId: 'a1', task: { goal: 'test' } });
  });

  it('context works without task', async () => {
    await agents.context('a1');
    expect(venue.operations.run).toHaveBeenCalledWith('v/ops/agent/context', { agentId: 'a1', task: undefined });
  });

  it('completeTask calls v/ops/agent/complete-task', async () => {
    await agents.completeTask({ answer: 42 });
    expect(venue.operations.run).toHaveBeenCalledWith('v/ops/agent/complete-task', { result: { answer: 42 } });
  });

  it('failTask calls v/ops/agent/fail-task', async () => {
    await agents.failTask('something went wrong');
    expect(venue.operations.run).toHaveBeenCalledWith('v/ops/agent/fail-task', { error: 'something went wrong' });
  });

  describe('events', () => {
    function drain<T>(gen: AsyncGenerator<T>): Promise<T[]> {
      return (async () => {
        const out: T[] = [];
        for await (const v of gen) out.push(v);
        return out;
      })();
    }

    it('GETs /api/v1/agents/{id}/sse (no job) and yields typed events', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        body: mockSSEBody([
          'event: status\ndata: {"seq":1,"ts":1,"agentId":"a1","address":"did:x/g/a1","type":"status","status":"RUNNING"}\n\n',
          'event: run:start\ndata: {"seq":2,"ts":2,"agentId":"a1","address":"did:x/g/a1","type":"run:start","run":1}\n\n',
        ]),
      });

      const events = await drain(agents.events('a1'));

      expect(venue.operations.run).not.toHaveBeenCalled();
      expect(events).toEqual([
        { seq: 1, ts: 1, agentId: 'a1', address: 'did:x/g/a1', type: 'status', status: 'RUNNING' },
        { seq: 2, ts: 2, agentId: 'a1', address: 'did:x/g/a1', type: 'run:start', run: 1 },
      ]);
      const u = new URL(String(mockFetch.mock.calls[0][0]));
      expect(u.pathname).toBe('/api/v1/agents/a1/sse');
      expect(u.searchParams.toString()).toBe('');
      expect(mockFetch.mock.calls[0][1].headers.Authorization).toBe('Bearer tok');
    });

    it('yields progress events and a stopped cycle, typed (#166)', async () => {
      const env = { ts: 1, agentId: 'a1', address: 'did:x/g/a1' };
      const sent: AgentEvent[] = [
        { ...env, seq: 1, type: 'inference:progress' },
        { ...env, seq: 2, type: 'inference:progress', content: 'Hel' },
        { ...env, seq: 3, type: 'inference:progress', content: 'Hello' },
        { ...env, seq: 4, type: 'tool:progress', id: 'c1', name: 'fetch', message: 'half', detail: { progress: { message: 'half' } } },
        { ...env, seq: 5, type: 'tool:progress', id: 'c1', name: 'fetch' },
        { ...env, seq: 6, type: 'cycle:end', run: 1, cycle: 1, ms: 5, error: 'stopped', cancelled: true },
      ];
      mockFetch.mockResolvedValueOnce({
        ok: true, status: 200,
        body: mockSSEBody(sent.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`)),
      });

      const events = await drain(agents.events('a1'));
      expect(events).toEqual(sent);

      // The union narrows on `type`, and each text replaces the last.
      let text: string | undefined;
      let stopped = false;
      for (const e of events) {
        if (e.type === 'inference:progress' && e.content !== undefined) text = e.content;
        if (e.type === 'cycle:end') stopped = e.cancelled === true;
      }
      expect(text).toBe('Hello');
      expect(stopped).toBe(true);
    });

    it('passes sessionId and detail as query params', async () => {
      mockFetch.mockResolvedValueOnce({ ok: true, status: 200, body: mockSSEBody([]) });
      await drain(agents.events('a1', { sessionId: 'deadbeef', detail: false }));
      const u = new URL(String(mockFetch.mock.calls[0][0]));
      expect(u.searchParams.get('sessionId')).toBe('deadbeef');
      expect(u.searchParams.get('detail')).toBe('false');
    });

    it('forwards signal to fetch', async () => {
      mockFetch.mockResolvedValueOnce({ ok: true, status: 200, body: mockSSEBody([]) });
      const controller = new AbortController();
      await drain(agents.events('a1', { signal: controller.signal }));
      expect(mockFetch.mock.calls[0][1].signal).toBe(controller.signal);
    });

    it('rejects without invoking on a route-missing 404, and latches', async () => {
      mockFetch.mockResolvedValueOnce({ ok: false, status: 404,
        json: () => Promise.resolve({ error: 'Endpoint GET /api/v1/agents/a1/sse not found' }),
        text: () => Promise.resolve('Endpoint GET /api/v1/agents/a1/sse not found') });

      await expect(agents.events('a1').next()).rejects.toBeInstanceOf(UnsupportedVenueFeatureError);
      expect(venue.operations.run).not.toHaveBeenCalled();

      // Latched — a second call skips the network entirely.
      await expect(agents.events('a1').next()).rejects.toBeInstanceOf(UnsupportedVenueFeatureError);
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    it('propagates a per-resource "Agent not found" 404 without latching', async () => {
      mockFetch.mockResolvedValueOnce({ ok: false, status: 404,
        json: () => Promise.resolve({ error: 'Agent not found: ghost' }),
        text: () => Promise.resolve('Agent not found: ghost') });

      await expect(agents.events('ghost').next()).rejects.toThrow('Agent not found: ghost');
      expect(venue.operations.run).not.toHaveBeenCalled();

      // Not latched — a later call still hits the network.
      mockFetch.mockResolvedValueOnce({ ok: true, status: 200, body: mockSSEBody([]) });
      await drain(agents.events('a1'));
      expect(mockFetch).toHaveBeenCalledTimes(2);
    });
  });
});

/** Body for a mocked streaming Response built from raw SSE text chunks. */
function mockSSEBody(chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  let index = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (index < chunks.length) {
        controller.enqueue(encoder.encode(chunks[index]));
        index++;
      } else {
        controller.close();
      }
    },
  });
}

// ── typed session transcript + ordering (covia-sdk#22) ──────────────────────
//
// Session discovery already existed; what consumers still had to know was the
// storage layout of the transcript — that turns live at frames[].conversation,
// that an entry there may be an archived segment rather than a turn, and that
// segments nest. These cover that assembly and the paging order around it.

describe('AgentManager session transcripts', () => {
  let venue: ReturnType<typeof createMockVenue>;
  let agents: AgentManager;

  const turn = (role: string, content: string, extra: any = {}) => ({ role, content, ...extra });

  beforeEach(() => {
    mockFetch.mockReset();
    venue = createMockVenue();
    agents = new AgentManager(venue);
  });

  function sessionValue(frames: unknown[], meta: any = { title: 'S' }) {
    return { meta, pending: [], frames };
  }

  function readsSession(value: unknown) {
    venue.workspace.read = jest.fn().mockResolvedValue({ exists: true, value }) as any;
  }

  it('flattens turns across frames in order', async () => {
    readsSession(sessionValue([
      { conversation: [turn('system', 'be nice'), turn('user', 'hi')] },
      { conversation: [turn('assistant', 'hello')] },
    ]));
    const s = await agents.getSession('a1', 'sess-1');
    expect(s.conversation.map((m) => [m.role, m.content])).toEqual([
      ['system', 'be nice'], ['user', 'hi'], ['assistant', 'hello'],
    ]);
  });

  it('reads migrated nested summaries without duplicates and preserves turn metadata', async () => {
    const first = turn('user', 'first', { ts: 17, jobId: 'job' });
    const second = turn('assistant', 'second');
    const third = turn('user', 'third');
    const frames = [{ historyVersion: 1, contextStart: 4, history: [
      first, { summary: 'inner', turns: 1, historyRange: [0, 1] }, second,
      third, { summary: 'outer', turns: 3, historyRange: [1, 4] },
      turn('assistant', 'fourth'),
    ] }, { conversation: [turn('user', 'legacy child')] }];
    readsSession(sessionValue(frames));
    const session = await agents.getSession('a1', 'sess-1');
    expect(session.conversation).toEqual([first, second, third,
      turn('assistant', 'fourth'), turn('user', 'legacy child')]);
    expect(session.frames).toEqual(frames);
  });

  it('reads deeply compacted histories without a depth cutoff', async () => {
    const history: unknown[] = [turn('user', 'original')];
    for (let i = 1; i <= 100; i++) history.push({ summary: 'summary', turns: 1, historyRange: [i - 1, i] });
    readsSession(sessionValue([{ historyVersion: 1, contextStart: 100, history }]));
    expect((await agents.getSession('a1', 'sess-1')).conversation).toEqual([turn('user', 'original')]);
  });

  it.each([
    { historyVersion: 2, contextStart: 0, history: [] },
    { historyVersion: 1, contextStart: -1, history: [] },
    { historyVersion: 1, contextStart: 0.5, history: [] },
    { historyVersion: 1, contextStart: 1, history: [] },
    { historyVersion: 1, contextStart: 0, history: [], conversation: [] },
    { historyVersion: 1, contextStart: 0, history: [{ summary: 'cycle', turns: 1, historyRange: [0, 1] }] },
  ])('rejects malformed or unsupported history: %j', async (frame) => {
    readsSession(sessionValue([frame]));
    await expect(agents.getSession('a1', 'sess-1')).rejects.toThrow();
  });

  it('preserves the audit fields on a turn', async () => {
    readsSession(sessionValue([{
      conversation: [turn('user', 'hi', { ts: 17, jobId: '0xabc', source: 'chat', tokens: 3 })],
    }]));
    const [m] = (await agents.getSession('a1', 'sess-1')).conversation;
    expect(m).toMatchObject({ ts: 17, jobId: '0xabc', source: 'chat', tokens: 3 });
  });

  it('keeps a tool turn with structuredContent and no text content', async () => {
    readsSession(sessionValue([{
      conversation: [{ role: 'tool', id: 'call-1', structuredContent: { rows: 2 }, isError: false }],
    }]));
    const [m] = (await agents.getSession('a1', 'sess-1')).conversation;
    expect(m).toMatchObject({ role: 'tool', id: 'call-1', structuredContent: { rows: 2 } });
    expect(m.content).toBeUndefined();
  });

  it('expands a compacted segment back into the turns it archived', async () => {
    readsSession(sessionValue([{
      conversation: [
        { summary: 'talked about cats', turns: 2, items: [turn('user', 'cats?'), turn('assistant', 'yes')] },
        turn('user', 'and dogs?'),
      ],
    }]));
    const s = await agents.getSession('a1', 'sess-1');
    // The summary stands in for the provider; the transcript keeps the history.
    expect(s.conversation.map((m) => m.content)).toEqual(['cats?', 'yes', 'and dogs?']);
  });

  it('expands nested compacted segments', async () => {
    readsSession(sessionValue([{
      conversation: [{
        summary: 'outer', items: [
          { summary: 'inner', items: [turn('user', 'deep')] },
          turn('assistant', 'shallow'),
        ],
      }],
    }]));
    const s = await agents.getSession('a1', 'sess-1');
    expect(s.conversation.map((m) => m.content)).toEqual(['deep', 'shallow']);
  });

  it('skips entries that are neither a turn nor a segment', async () => {
    readsSession(sessionValue([{
      conversation: [turn('user', 'hi'), { role: 'narrator', content: 'x' }, null, 'junk', { note: 1 }],
    }]));
    const s = await agents.getSession('a1', 'sess-1');
    // An unknown role would otherwise render as a blank message.
    expect(s.conversation.map((m) => m.content)).toEqual(['hi']);
  });

  it('reads a legacy archive nested deeper than 32 levels without dropping turns (#107)', async () => {
    let conversation: unknown[] = [turn('user', 'oldest')];
    for (let i = 1; i <= 40; i++) {
      conversation = [{ summary: `s${i}`, turns: 1, items: conversation }, turn('user', `t${i}`)];
    }
    readsSession(sessionValue([{ conversation }]));
    const s = await agents.getSession('a1', 'sess-1');
    expect(s.conversation.map((m) => m.content)).toEqual(
      ['oldest', ...Array.from({ length: 40 }, (_, i) => `t${i + 1}`)]);
  });

  it('rejects overlapping summary coverage rather than dropping repeated turns (#107)', async () => {
    readsSession(sessionValue([{ historyVersion: 1, contextStart: 2, history: [
      turn('user', 'a'), turn('assistant', 'b'),
      { summary: 'both', turns: 2, historyRange: [0, 2] },
      { summary: 'again', turns: 1, historyRange: [1, 2] },
    ] }]));
    await expect(agents.getSession('a1', 'sess-1')).rejects.toThrow(/overlapping/);
  });

  it.each([
    ['a non-map frame', ['junk']],
    ['a conversation that is not a vector', [{ conversation: 'hi' }]],
    ['a segment whose items is not a vector', [{ conversation: [{ summary: 's', items: 'x' }] }]],
    ['historyRange in a legacy frame', [{ conversation: [{ summary: 's', turns: 1, historyRange: [0, 0] }] }]],
  ])('rejects %s in a legacy session (#107)', async (_label, frames) => {
    readsSession(sessionValue(frames));
    await expect(agents.getSession('a1', 'sess-1')).rejects.toThrow();
  });

  it('still shows every turn after compactSession, in both stored formats (#125)', async () => {
    const t1 = turn('user', 'q1'), t2 = turn('assistant', 'a1'), t3 = turn('user', 'q2');
    // Versioned: the summary covers [contextStart, count) and contextStart moves to it.
    readsSession(sessionValue([{ historyVersion: 1, contextStart: 2, history: [
      t1, t2, { summary: 'talked about q1', turns: 2, historyRange: [0, 2] }, t3,
    ] }]));
    expect((await agents.getSession('a1', 'sess-1')).conversation).toEqual([t1, t2, t3]);
    // Legacy: the old conversation is nested under the summary segment.
    readsSession(sessionValue([{ conversation: [{ summary: 'talked about q1', turns: 2, items: [t1, t2] }, t3] }]));
    expect((await agents.getSession('a1', 'sess-1')).conversation).toEqual([t1, t2, t3]);
  });

  it('gives an empty transcript for a session with no frames', async () => {
    readsSession(sessionValue([]));
    expect((await agents.getSession('a1', 'sess-1')).conversation).toEqual([]);
  });

  it('tolerates a frame with no conversation vector', async () => {
    readsSession(sessionValue([{ description: 'root' }, { conversation: [turn('user', 'hi')] }]));
    expect((await agents.getSession('a1', 'sess-1')).conversation).toHaveLength(1);
  });

  it('keeps frames verbatim alongside the transcript', async () => {
    const frames = [{ conversation: [turn('user', 'hi')], description: 'root' }];
    readsSession(sessionValue(frames));
    const s = await agents.getSession('a1', 'sess-1');
    expect(s.frames).toEqual(frames);
  });

  it('builds the transcript for listed sessions too', async () => {
    venue.workspace.slice = jest.fn().mockResolvedValue({
      exists: true, count: 1, offset: 0,
      values: [{ key: 'sess-1', value: sessionValue([{ conversation: [turn('user', 'hi')] }]) }],
    }) as any;
    const page = await agents.listSessions('a1');
    expect(page.items[0].conversation.map((m) => m.content)).toEqual(['hi']);
  });

  // A session's slice key may be 0x or bare hex; agent:chat returns its
  // sessionId as 0x hex from venue 0.12 (covia-sdk#139). Both must name one session.
  it('lists a session under the 0x id a chat returns, whatever its key form', async () => {
    venue.workspace.slice = jest.fn().mockResolvedValue({
      exists: true, count: 2, offset: 0,
      values: [
        { key: '0xABCDEF01', value: sessionValue([]) },
        { key: 'abcdef02', value: sessionValue([]) },
      ],
    }) as any;
    const page = await agents.listSessions('a1');
    expect(page.items.map((s) => s.id)).toEqual(['0xabcdef01', '0xabcdef02']);
  });

  it('reads a session given its id in either form under the same 0x id', async () => {
    readsSession(sessionValue([]));
    await expect(agents.getSession('a1', '0xabcdef01')).resolves.toMatchObject({ id: '0xabcdef01' });
    readsSession(sessionValue([]));
    await expect(agents.getSession('a1', 'abcdef01')).resolves.toMatchObject({ id: '0xabcdef01' });
  });
});

describe('AgentManager.listSessions ordering', () => {
  let venue: ReturnType<typeof createMockVenue>;
  let agents: AgentManager;

  function sessions(n: number) {
    return Array.from({ length: n }, (_, i) => ({
      key: `s${i}`, value: { meta: { created: i }, pending: [], frames: [] },
    }));
  }

  function indexOf(entries: any[]) {
    venue.workspace.slice = jest.fn(async (_p: string, offset = 0, limit = 100) => ({
      exists: true, values: entries.slice(offset, offset + limit), count: entries.length, offset,
    })) as any;
    venue.workspace.count = jest.fn(async () => ({ exists: true, count: entries.length })) as any;
  }

  beforeEach(() => {
    mockFetch.mockReset();
    venue = createMockVenue();
    agents = new AgentManager(venue);
  });

  it('defaults to the index order, unchanged from before', async () => {
    indexOf(sessions(5));
    const page = await agents.listSessions('a1', { offset: 1, limit: 2 });
    expect(page.items.map((s) => s.id)).toEqual(['s1', 's2']);
    expect(venue.workspace.count).not.toHaveBeenCalled();
  });

  it('takes a desc window from the end of the index', async () => {
    indexOf(sessions(10));
    const page = await agents.listSessions('a1', { offset: 2, limit: 3, order: 'desc' });
    expect(venue.workspace.slice).toHaveBeenCalledWith('g/a1/sessions', 5, 3);
    expect(page.items.map((s) => s.id)).toEqual(['s7', 's6', 's5']);
    expect(page).toMatchObject({ total: 10, offset: 2, limit: 3 });
  });

  it('re-places a desc window when sessions were minted mid-read', async () => {
    indexOf(sessions(10));
    venue.workspace.count = jest.fn(async () => ({ exists: true, count: 8 })) as any;
    const page = await agents.listSessions('a1', { limit: 2, order: 'desc' });
    expect(venue.workspace.slice).toHaveBeenNthCalledWith(1, 'g/a1/sessions', 6, 2);
    expect(venue.workspace.slice).toHaveBeenNthCalledWith(2, 'g/a1/sessions', 8, 2);
    expect(page.items.map((s) => s.id)).toEqual(['s9', 's8']);
  });

  it('clamps a desc window that runs past the start', async () => {
    indexOf(sessions(3));
    const page = await agents.listSessions('a1', { offset: 1, limit: 10, order: 'desc' });
    expect(page.items.map((s) => s.id)).toEqual(['s1', 's0']);
  });

  it('returns an empty desc page past the end without reading', async () => {
    indexOf(sessions(3));
    const page = await agents.listSessions('a1', { offset: 99, limit: 5, order: 'desc' });
    expect(page.items).toEqual([]);
    expect(page.total).toBe(3);
    expect(venue.workspace.slice).not.toHaveBeenCalled();
  });
});

describe('AgentManager session settings (covia 0.13)', () => {
  const op = 'v/ops/agent/update-session';
  let venue: ReturnType<typeof createMockVenue> & { lastKnownStatus?: StatusData };
  let agents: AgentManager;

  beforeEach(() => {
    venue = createMockVenue();
    venue.lastKnownStatus = { version: '0.13.0', venueVersion: 5 };
    agents = new AgentManager(venue);
  });

  it('chat sends sessionConfig for the session it creates', async () => {
    await agents.chat('a1', 'hi', undefined, { sessionConfig: { model: 'gpt-x' } });
    expect(venue.operations.run).toHaveBeenCalledWith('v/ops/agent/chat', {
      agentId: 'a1', message: 'hi', sessionId: undefined, sessionConfig: { model: 'gpt-x' },
    });
  });

  it('request sends sessionConfig with the other options', async () => {
    await agents.request('a1', { task: 't' }, { sessionConfig: { accepts: 'anyone' } });
    expect(venue.operations.run).toHaveBeenCalledWith('v/ops/agent/request', {
      agentId: 'a1', input: { task: 't' }, sessionConfig: { accepts: 'anyone' },
    });
  });

  it('chat and request refuse sessionConfig on a venue whose status has no venueVersion', async () => {
    venue.lastKnownStatus = { version: '0.12.0-SNAPSHOT' };
    await expect(agents.chat('a1', 'hi', undefined, { sessionConfig: { model: 'm' } }))
      .rejects.toBeInstanceOf(UnsupportedVenueFeatureError);
    await expect(agents.request('a1', {}, { sessionConfig: { model: 'm' } }))
      .rejects.toThrow(/predates session settings/);
    expect(venue.operations.run).not.toHaveBeenCalled();
  });

  it('chat without sessionConfig works on an older venue', async () => {
    venue.lastKnownStatus = { version: '0.12.0' };
    await agents.chat('a1', 'hi');
    expect(venue.operations.run).toHaveBeenCalledTimes(1);
  });

  it('sessionConfig goes ahead when no status is known', async () => {
    venue.lastKnownStatus = undefined;
    await agents.chat('a1', 'hi', undefined, { sessionConfig: { model: 'm' } });
    expect(venue.operations.run).toHaveBeenCalledTimes(1);
  });

  it('updateSession sends set and remove, leaving out what is not given', async () => {
    const result = { agentId: 'a1', sessionId: '0xab', config: { model: 'm' } };
    venue.operations.run.mockResolvedValueOnce(result);
    expect(await agents.updateSession('a1', '0xab', { set: { model: 'm' }, remove: ['accepts'] })).toEqual(result);
    expect(venue.operations.run).toHaveBeenCalledWith(op, {
      agentId: 'a1', sessionId: '0xab', set: { model: 'm' }, remove: ['accepts'],
    });
    await agents.updateSession('a1', '0xab', { remove: ['model'] });
    expect(venue.operations.run).toHaveBeenLastCalledWith(op, { agentId: 'a1', sessionId: '0xab', remove: ['model'] });
  });

  it('updateSession maps a venue without the operation to UnsupportedVenueFeatureError', async () => {
    venue.lastKnownStatus = undefined;
    venue.operations.run.mockRejectedValueOnce(
      new GridError(400, `Error invoking operation: Cannot resolve operation: ${op}`));
    await expect(agents.updateSession('a1', '0xab', { set: { model: 'm' } }))
      .rejects.toBeInstanceOf(UnsupportedVenueFeatureError);
  });

  it('updateSession refuses up front on a venue whose status has no venueVersion', async () => {
    venue.lastKnownStatus = { version: '0.12.0' };
    await expect(agents.updateSession('a1', '0xab', { set: { model: 'm' } }))
      .rejects.toBeInstanceOf(UnsupportedVenueFeatureError);
    expect(venue.operations.run).not.toHaveBeenCalled();
  });

  it('updateSession propagates the venue\'s other refusals untouched', async () => {
    const denied = new JobFailedError({ id: '0x1', status: 'FAILED' as any, error: 'Capability denied' });
    venue.operations.run.mockRejectedValueOnce(denied);
    await expect(agents.updateSession('a1', '0xab', { set: { model: 'm' } })).rejects.toBe(denied);
  });
});

describe('AgentManager.cancelTurn (covia 0.13, #166)', () => {
  const op = 'v/ops/agent/cancel-turn';
  let venue: ReturnType<typeof createMockVenue> & { lastKnownStatus?: StatusData };
  let agents: AgentManager;

  beforeEach(() => {
    venue = createMockVenue();
    venue.lastKnownStatus = { version: '0.13.0', venueVersion: 5 };
    agents = new AgentManager(venue);
  });

  it('stops the turn, sending only what is given', async () => {
    const result = { agentId: 'a1', address: 'did:x/g/a1', sessionId: '0xab', cancelled: true };
    venue.operations.run.mockResolvedValueOnce(result);
    expect(await agents.cancelTurn('a1', '0xab')).toEqual(result);
    expect(venue.operations.run).toHaveBeenCalledWith(op, { agentId: 'a1', sessionId: '0xab' });
  });

  it('sends toolCallId and reason', async () => {
    await agents.cancelTurn('a1', '0xab', { toolCallId: 'c1', reason: 'not needed' });
    expect(venue.operations.run).toHaveBeenCalledWith(op, {
      agentId: 'a1', sessionId: '0xab', toolCallId: 'c1', reason: 'not needed',
    });
  });

  it('resolves with cancelled: false when nothing was running', async () => {
    venue.operations.run.mockResolvedValueOnce({ agentId: 'a1', sessionId: '0xab', cancelled: false });
    await expect(agents.cancelTurn('a1', '0xab')).resolves.toMatchObject({ cancelled: false });
  });

  it('refuses up front on a venue whose status has no venueVersion', async () => {
    venue.lastKnownStatus = { version: '0.12.1' };
    await expect(agents.cancelTurn('a1', '0xab')).rejects.toBeInstanceOf(UnsupportedVenueFeatureError);
    expect(venue.operations.run).not.toHaveBeenCalled();
  });

  it('maps a venue without the operation to UnsupportedVenueFeatureError', async () => {
    venue.operations.run.mockRejectedValueOnce(
      new GridError(400, `Error invoking operation: Cannot resolve operation: ${op}`));
    await expect(agents.cancelTurn('a1', '0xab')).rejects.toBeInstanceOf(UnsupportedVenueFeatureError);
  });

  it('propagates the venue\'s other refusals untouched', async () => {
    const denied = new JobFailedError({ id: '0x1', status: 'FAILED' as any, error: 'Capability denied' });
    venue.operations.run.mockRejectedValueOnce(denied);
    await expect(agents.cancelTurn('a1', '0xab')).rejects.toBe(denied);
  });
});

describe('AgentManager session record config', () => {
  it('getSession keeps the interrupted mark on a reply that broke off (#166)', async () => {
    const venue = createMockVenue();
    const agents = new AgentManager(venue);
    venue.workspace.read.mockResolvedValueOnce({ exists: true, value: { frames: [{ conversation: [
      { role: 'user', content: 'hi' },
      { role: 'assistant', content: 'Hel', interrupted: true },
    ] }] } });
    const { conversation } = await agents.getSession('a1', '0xab');
    expect(conversation.map((t) => t.interrupted)).toEqual([undefined, true]);
  });


  it('getSession carries the session\'s own settings, and none when it has none', async () => {
    const venue = createMockVenue();
    const agents = new AgentManager(venue);
    venue.workspace.read.mockResolvedValueOnce({ exists: true, value: { frames: [], config: { model: 'm', accepts: 'owner' } } });
    expect((await agents.getSession('a1', '0xab')).config).toEqual({ model: 'm', accepts: 'owner' });
    venue.workspace.read.mockResolvedValueOnce({ exists: true, value: { frames: [] } });
    expect((await agents.getSession('a1', '0xab')).config).toBeUndefined();
  });
});
