import { CoviaError, ErrorCodes, GridError, JobFailedError, RunStatus, UnsupportedVenueFeatureError } from '../types';

describe('CoviaError', () => {
  it('is an instance of Error', () => {
    const err = new CoviaError('test');
    expect(err).toBeInstanceOf(Error);
    expect(err).toBeInstanceOf(CoviaError);
  });

  it('sets name to CoviaError', () => {
    const err = new CoviaError('test');
    expect(err.name).toBe('CoviaError');
  });

  it('sets message', () => {
    const err = new CoviaError('something went wrong');
    expect(err.message).toBe('something went wrong');
  });

  it('defaults code to null', () => {
    const err = new CoviaError('test');
    expect(err.code).toBeNull();
  });

  it('accepts a custom code', () => {
    const err = new CoviaError('not found', 404);
    expect(err.code).toBe(404);
    expect(err.message).toBe('not found');
  });

  it('has a stack trace', () => {
    const err = new CoviaError('test');
    expect(err.stack).toBeDefined();
  });
});

describe('RunStatus', () => {
  it('has all expected values', () => {
    expect(RunStatus.COMPLETE).toBe('COMPLETE');
    expect(RunStatus.FAILED).toBe('FAILED');
    expect(RunStatus.PENDING).toBe('PENDING');
    expect(RunStatus.STARTED).toBe('STARTED');
    expect(RunStatus.CANCELLED).toBe('CANCELLED');
    expect(RunStatus.TIMEOUT).toBe('TIMEOUT');
    expect(RunStatus.REJECTED).toBe('REJECTED');
    expect(RunStatus.INPUT_REQUIRED).toBe('INPUT_REQUIRED');
    expect(RunStatus.AUTH_REQUIRED).toBe('AUTH_REQUIRED');
    expect(RunStatus.PAUSED).toBe('PAUSED');
  });

  it('has exactly 10 values', () => {
    const values = Object.values(RunStatus);
    expect(values).toHaveLength(10);
  });
});


describe('exclusive agent lifecycle contracts', () => {
  it('accepts current result shapes without legacy creation flags', () => {
    const created: import('../types').AgentCreateResult = { agentId: 'a', status: 'SLEEPING', warnings: ['check tools'] };
    const forked: import('../types').AgentForkResult = { agentId: 'b', status: 'SLEEPING', forkedFrom: 'a' };
    expect(created.warnings).toEqual(['check tools']);
    expect(forked.forkedFrom).toBe('a');
    // @ts-expect-error overwrite was removed from the venue contract
    const createInput: import('../types').AgentCreateInput = { agentId: 'a', overwrite: true };
    // @ts-expect-error overwrite was removed from the venue contract
    const forkInput: import('../types').AgentForkInput = { agentId: 'b', sourceId: 'a', overwrite: true };
    expect(createInput.agentId).toBe('a');
    expect(forkInput.sourceId).toBe('a');
  });
});


it('accepts both agent deletion result shapes', () => {
  const terminated: import('../types').AgentDeleteResult = { agentId: 'a', status: 'TERMINATED' };
  const removed: import('../types').AgentDeleteResult = { agentId: 'a', address: 'g/a', removed: true };
  expect(terminated.status).toBe('TERMINATED');
  expect(removed.removed).toBe(true);
  expect(removed.status).toBeUndefined();
});

describe('failure errorCode and info (covia 0.13)', () => {
  it('JobFailedError exposes the job record\'s errorCode and info', () => {
    const info = { provider: 'openai', model: 'gpt-x', category: 'safety' };
    const err = new JobFailedError({
      id: '0x1', status: RunStatus.FAILED, error: 'The provider declined', errorCode: ErrorCodes.MODEL_DECLINED, info,
    });
    expect(err.errorCode).toBe('model:declined');
    expect(err.info).toEqual(info);
    expect(err.message).toBe('Job 0x1 FAILED: The provider declined');
  });

  it('JobFailedError has no errorCode or info on a record without them, or with ill-typed ones', () => {
    expect(new JobFailedError({ id: '0x1', status: RunStatus.FAILED, error: 'x' }).errorCode).toBeUndefined();
    const odd = new JobFailedError({ id: '0x1', errorCode: 42, info: ['not', 'a', 'map'] } as any);
    expect(odd.errorCode).toBeUndefined();
    expect(odd.info).toBeUndefined();
  });

  it('GridError reads errorCode and info from a failed /run body', () => {
    const body = { title: 'Bad Request', status: 400, detail: 'Unknown sessionId', error: 'Unknown sessionId',
      errorCode: 'agent:unknown-session', info: { sessionId: '0xab' } };
    const err = new GridError(400, 'Unknown sessionId', body);
    expect(err.errorCode).toBe(ErrorCodes.AGENT_UNKNOWN_SESSION);
    expect(err.info).toEqual({ sessionId: '0xab' });
    expect(new GridError(500, 'boom', 'plain text').errorCode).toBeUndefined();
    expect(new GridError(500, 'boom').info).toBeUndefined();
  });

  it('UnsupportedVenueFeatureError keeps its default message and takes a custom one', () => {
    expect(new UnsupportedVenueFeatureError('agent reads').message).toMatch(/without creating a job/);
    const custom = new UnsupportedVenueFeatureError('session settings', 'too old');
    expect(custom.message).toBe('too old');
    expect(custom.feature).toBe('session settings');
  });
});
