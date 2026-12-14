import { Venue } from '../Venue';
import { CoviaError, GridError } from '../types';

// run() through POST /api/v1/run (covia #316, covia-sdk #150): private
// execution (covia #192) and `direct` runs answer with the result itself.
// /invoke always creates a durable Job and rejects `private`. Deterministic:
// the mocked venue answers at once, so nothing polls or sleeps.

const mockFetch = jest.fn();
global.fetch = mockFetch as any;

const ok = (body: any) => ({ ok: true, status: 200, headers: { get: () => null }, json: () => Promise.resolve(body) });
const err = (status: number, body: any = {}) => ({ ok: false, status, headers: { get: () => null }, json: () => Promise.resolve(body) });

function venueWith(response: any) {
  mockFetch.mockReset();
  mockFetch.mockResolvedValue(ok(response));
  const v = new Venue({ baseUrl: 'https://venue.example', venueId: 'did:key:zV', name: 't' });
  return v;
}

const url = (i = 0) => mockFetch.mock.calls[i][0];
const body = (i = 0) => JSON.parse(mockFetch.mock.calls[i][1].body);

describe('private-jobs mode', () => {
  it('can be selected per run without mutating the venue', async () => {
    const v = venueWith({ answer: 42 });
    const out = await v.operations.run<{ answer: number }>('v/test/ops/echo', { x: 1 }, { private: true });
    expect(out.answer).toBe(42);
    expect(v.privateJobs).toBe(false);
    expect(url()).toBe('https://venue.example/api/v1/run');
    expect(body()).toEqual({ operation: 'v/test/ops/echo', input: { x: 1 }, private: true });
  });

  it('rejects per-invocation private mode before making a request', async () => {
    const v = venueWith({});
    await expect(v.operations.invoke('v/test/ops/echo', {}, { private: true })).rejects.toBeInstanceOf(CoviaError);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('run() under setPrivate(true) posts once to /api/v1/run and returns the answer', async () => {
    const v = venueWith({ answer: 42 });
    v.setPrivate(true);
    const out = await v.operations.run<any>('v/test/ops/echo', { x: 1 });
    expect(out.answer).toBe(42);
    expect(mockFetch).toHaveBeenCalledTimes(1);          // ONE request, no polling
    expect(url()).toBe('https://venue.example/api/v1/run');
    expect(body().private).toBe(true);
    expect(body().wait).toBeUndefined();                 // /run has no wait window
  });

  it('passes ucans through on a private run', async () => {
    const v = venueWith({});
    await v.operations.run('v/test/ops/echo', {}, { private: true, ucans: ['u1'] });
    expect(body().ucans).toEqual(['u1']);
  });

  it('surfaces a failed private run as the venue answered it', async () => {
    mockFetch.mockReset();
    mockFetch.mockResolvedValue(err(400, { error: 'Error running operation: boom' }));
    const v = new Venue({ baseUrl: 'https://venue.example', venueId: 'did:key:zV', name: 't' });
    const run = v.operations.run('v/test/ops/fail', {}, { private: true });
    await expect(run).rejects.toBeInstanceOf(GridError);
    await expect(run).rejects.toThrow(/boom/);
  });

  it('invoke() under private mode fails loudly', async () => {
    const v = venueWith({});
    v.setPrivate(true);
    await expect(v.operations.invoke('v/test/ops/echo', {})).rejects.toBeInstanceOf(CoviaError);
    expect(mockFetch).not.toHaveBeenCalled();            // refused before any request
  });

  it('per-call { private: false } opts out of connection-wide private mode', async () => {
    // run() and invoke() must agree on precedence: an explicit per-call
    // option (true OR false) overrides the deprecated venue-wide flag.
    const v = venueWith({ id: 'j1', status: 'COMPLETE', output: { answer: 7 } });
    v.setPrivate(true);
    const out = await v.operations.run<any>('v/test/ops/echo', { x: 1 }, { private: false });
    expect(out.answer).toBe(7);
    expect(url()).toBe('https://venue.example/api/v1/invoke');  // took the normal invoke path
    expect(body().private).toBeUndefined();
  });

  it('invoke() honours a per-call { private: false } opt-out under private mode', async () => {
    const v = venueWith({ id: 'j1', status: 'COMPLETE', output: {} });
    v.setPrivate(true);
    const job = await v.operations.invoke('v/test/ops/echo', {}, { private: false });
    expect(job.id).toBe('j1');
  });

  it('POST requests still default Content-Type to application/json', async () => {
    const v = venueWith({ id: 'j1', status: 'COMPLETE', output: {} });
    await v.operations.invoke('v/test/ops/echo', {});
    expect(mockFetch.mock.calls[0][1].headers['Content-Type']).toBe('application/json');
  });

  it('setPrivate(false) restores normal invoke', async () => {
    const v = venueWith({ id: 'j1', status: 'COMPLETE', output: {} });
    v.setPrivate(true);
    v.setPrivate(false);
    const job = await v.operations.invoke('v/test/ops/echo', {});
    expect(job.id).toBe('j1');
    expect(body().private).toBeUndefined();
  });
});

describe('direct run', () => {
  it('returns secretFields outputs that the job record would hide', async () => {
    // The /run answer carries a new token's bearer in plain text; the same
    // run through /invoke reads it back from the job record as "HIDDEN".
    const v = venueWith({ id: 'tok1', token: 'cvt_secret' });
    const out = await v.operations.run<any>('v/ops/mcp/create-token', { name: 'x' }, { direct: true });
    expect(out.token).toBe('cvt_secret');
    expect(url()).toBe('https://venue.example/api/v1/run');
    expect(body()).toEqual({ operation: 'v/ops/mcp/create-token', input: { name: 'x' } });
  });

  it('stays non-private unless private is asked for', async () => {
    const v = venueWith({});
    await v.operations.run('v/test/ops/echo', {}, { direct: true, ucans: ['u1'] });
    expect(body().private).toBeUndefined();
    expect(body().ucans).toEqual(['u1']);
  });

  it('plain run() still invokes a Job', async () => {
    const v = venueWith({ id: 'j1', status: 'COMPLETE', output: { token: 'HIDDEN' } });
    const out = await v.operations.run<any>('v/ops/mcp/create-token', { name: 'x' });
    expect(out.token).toBe('HIDDEN');
    expect(url()).toBe('https://venue.example/api/v1/invoke');
  });
});

describe('ucan.verify', () => {
  it('calls v/ops/ucan/verify with token and check params', async () => {
    const v = venueWith({});
    const run = jest.fn().mockResolvedValue({ valid: true, authorises: true, att: [{ with: 'w/', can: 'crud/read', rootAuthority: 'owner' }] });
    (v as any)._operations = undefined;
    Object.defineProperty(v, 'operations', { value: { run, invoke: jest.fn() } });
    const r = await v.ucan.verify('jwt-here', { with: 'w/x', can: 'crud/read', aud: 'did:key:zBob' });
    expect(run).toHaveBeenCalledWith('v/ops/ucan/verify', { token: 'jwt-here', with: 'w/x', can: 'crud/read', aud: 'did:key:zBob' });
    expect(r.valid).toBe(true);
    expect(r.att?.[0].rootAuthority).toBe('owner');
  });
});
