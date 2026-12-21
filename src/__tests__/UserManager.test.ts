import { UserManager } from '../UserManager';
import { GridError, JobFailedError, UnsupportedVenueFeatureError } from '../types';

// list/info/listAuthenticators are job-free GETs to /api/v1/users (covia
// #255); revokeAuthenticator is a mutation and stays on the invoke/job path.
// Fetch is mocked for the GET surface, operations.run for the mutation. A
// 403 (signed in, not an operator) must propagate untouched — it is the
// frontend's operator-detection signal, never swallowed as "unsupported".
const mockFetch = jest.fn();
global.fetch = mockFetch as any;

function createMockVenue() {
  return {
    baseUrl: 'https://venue.example',
    venueId: 'did:key:zVenue',
    auth: { apply: jest.fn((h: Record<string, string>) => { h['Authorization'] = 'Bearer tok'; }) },
    operations: { run: jest.fn().mockResolvedValue({}) },
  };
}

function okJson(data: any) {
  mockFetch.mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve(data) });
}

function errJson(status: number, message: string) {
  mockFetch.mockResolvedValueOnce({
    ok: false, status,
    json: () => Promise.resolve({ error: message }),
    text: () => Promise.resolve(message),
  });
}

describe('UserManager', () => {
  let venue: ReturnType<typeof createMockVenue>;
  let users: UserManager;

  beforeEach(() => {
    mockFetch.mockReset();
    venue = createMockVenue();
    users = new UserManager(venue);
  });

  it('list GETs /api/v1/users (no job) and binds auth', async () => {
    okJson({ users: [{ did: 'did:key:z1', registered: true }], total: 1 });
    const r = await users.list();
    expect(venue.operations.run).not.toHaveBeenCalled();
    const u = new URL(String(mockFetch.mock.calls[0][0]));
    expect(u.pathname).toBe('/api/v1/users');
    expect(mockFetch.mock.calls[0][1].headers.Authorization).toBe('Bearer tok');
    expect(r).toEqual({ users: [{ did: 'did:key:z1', registered: true }], total: 1 });
  });

  it('list propagates a 403 untouched — the operator-detection signal, not swallowed', async () => {
    errJson(403, 'Venue administration denied: requires user/read on did:key:zVenue/users');
    const err = await users.list().catch((e) => e);
    expect(err).toBeInstanceOf(GridError);
    expect((err as GridError).statusCode).toBe(403);
    expect(venue.operations.run).not.toHaveBeenCalled();
  });

  it('list rejects without invoking and latches on a route-missing 404', async () => {
    errJson(404, 'Endpoint GET /api/v1/users not found');
    await expect(users.list()).rejects.toBeInstanceOf(UnsupportedVenueFeatureError);
    expect(venue.operations.run).not.toHaveBeenCalled();
    // Subsequent calls skip the probe entirely.
    await expect(users.info('did:key:z1')).rejects.toBeInstanceOf(UnsupportedVenueFeatureError);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('info on a user that just is not registered propagates the 404 — no latch', async () => {
    // Regression (mirrors AgentManager, covia#180): a per-resource 404 must
    // never be read as "venue lacks the route", or a real 404 permanently
    // downgrades every later read to UnsupportedVenueFeatureError.
    errJson(404, 'User is not registered at this venue: did:key:zghost');
    await expect(users.info('did:key:zghost')).rejects.toThrow('User is not registered at this venue');

    // The GET surface stays trusted: the next list still goes job-free.
    okJson({ users: [], total: 0 });
    await users.list();
    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(venue.operations.run).not.toHaveBeenCalled();
  });

  it('info GETs /api/v1/users/{did}', async () => {
    okJson({ did: 'did:key:z1', registered: true, managed: false });
    const r = await users.info('did:key:z1');
    const u = new URL(String(mockFetch.mock.calls[0][0]));
    expect(u.pathname).toBe('/api/v1/users/did%3Akey%3Az1');
    expect(r.managed).toBe(false);
  });

  it('listAuthenticators GETs /api/v1/users/{did}/authentications', async () => {
    okJson({
      did: 'did:key:z1',
      authenticationKeys: {
        'did:key:zAuth1': { status: 'active', addedAt: 1000, addedBy: 'did:key:zVenue' },
      },
    });
    const r = await users.listAuthenticators('did:key:z1');
    const u = new URL(String(mockFetch.mock.calls[0][0]));
    expect(u.pathname).toBe('/api/v1/users/did%3Akey%3Az1/authentications');
    expect(r.authenticationKeys['did:key:zAuth1'].status).toBe('active');
  });

  it('revokeAuthenticator calls v/ops/user/authentication-revoke, not a GET', async () => {
    await users.revokeAuthenticator('did:key:zAuth1', 'did:key:z1', ['ucan-jwt']);
    expect(mockFetch).not.toHaveBeenCalled();
    expect(venue.operations.run).toHaveBeenCalledWith(
      'v/ops/user/authentication-revoke',
      { did: 'did:key:z1', key: 'did:key:zAuth1' },
      { ucans: ['ucan-jwt'] },
    );
  });

  describe('delete (#85)', () => {
    const record = { did: 'did:key:z1', deletedAt: 1762236000000, deletedBy: 'did:key:zOperator' };

    it('invokes v/ops/user/delete with the DID and UCAN proofs, not a REST call', async () => {
      venue.operations.run.mockResolvedValueOnce(record);
      expect(await users.delete('did:key:z1', ['ucan-jwt'])).toEqual(record);
      expect(mockFetch).not.toHaveBeenCalled();
      expect(venue.operations.run).toHaveBeenCalledWith(
        'v/ops/user/delete', { did: 'did:key:z1' }, { ucans: ['ucan-jwt'] });
    });

    it('passes a did:web DID through verbatim', async () => {
      await users.delete('did:web:example.com%3A8080:u:alice');
      expect(venue.operations.run).toHaveBeenCalledWith(
        'v/ops/user/delete', { did: 'did:web:example.com%3A8080:u:alice' }, { ucans: undefined });
    });

    it('returns the original record on a repeated deletion', async () => {
      venue.operations.run.mockResolvedValue(record);
      expect(await users.delete('did:key:z1')).toEqual(record);
      expect(await users.delete('did:key:z1')).toEqual(record);
    });

    it('propagates the failed Job for a caller without user/delete authority', async () => {
      const denied = new JobFailedError({ id: '0xjob', status: 'FAILED' as any, error: 'Venue administration denied: requires user/delete' });
      venue.operations.run.mockRejectedValueOnce(denied);
      await expect(users.delete('did:key:z1')).rejects.toBe(denied);
    });
  });
});

describe('UserManager settings (covia 0.13)', () => {
  let venue: ReturnType<typeof createMockVenue>;
  let users: UserManager;

  beforeEach(() => {
    mockFetch.mockReset();
    venue = createMockVenue();
    users = new UserManager(venue);
  });

  it('updateConfig runs user:update-config with set and remove only as given', async () => {
    venue.operations.run.mockResolvedValueOnce({ did: 'did:key:z1', config: { timezone: 'Europe/London' } });
    const r = await users.updateConfig({ set: { timezone: 'Europe/London' } });
    expect(venue.operations.run).toHaveBeenCalledWith(
      'v/ops/user/update-config', { set: { timezone: 'Europe/London' } }, { ucans: undefined });
    expect(r.config.timezone).toBe('Europe/London');
    await users.updateConfig({ remove: ['timezone'] }, 'did:key:z2', ['ucan']);
    expect(venue.operations.run).toHaveBeenLastCalledWith(
      'v/ops/user/update-config', { did: 'did:key:z2', remove: ['timezone'] }, { ucans: ['ucan'] });
  });

  it('setConfig runs user:set-config with the whole config', async () => {
    await users.setConfig({});
    expect(venue.operations.run).toHaveBeenCalledWith('v/ops/user/set-config', { config: {} }, { ucans: undefined });
  });

  it('maps a venue without the operation to UnsupportedVenueFeatureError', async () => {
    venue.operations.run.mockRejectedValueOnce(
      new GridError(400, 'Error invoking operation: Cannot resolve operation: v/ops/user/update-config'));
    const err = await users.updateConfig({ set: { timezone: 'UTC' } }).catch((e) => e);
    expect(err).toBeInstanceOf(UnsupportedVenueFeatureError);
    expect(err.message).toMatch(/predates user settings/);
  });

  it('propagates other failures untouched', async () => {
    const bad = new JobFailedError({ id: '0x1', error: 'Unknown time zone: Mars/Base' });
    venue.operations.run.mockRejectedValueOnce(bad);
    await expect(users.setConfig({ timezone: 'Mars/Base' })).rejects.toBe(bad);
  });
});
