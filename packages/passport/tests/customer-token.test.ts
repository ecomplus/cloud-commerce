import {
  describe, test, expect, vi, beforeEach,
} from 'vitest';

const { docs, apiCall, apiAuth } = vi.hoisted(() => ({
  docs: new Map<string, any>(),
  apiCall: vi.fn(),
  apiAuth: { authenticationId: 'a'.repeat(24), apiKey: 'key-1' },
}));

vi.mock('firebase-admin/firestore', () => ({
  getFirestore: () => ({
    doc: (path: string) => ({
      get: async () => ({ data: () => docs.get(path) }),
      set: async (data: any) => { docs.set(path, data); },
    }),
  }),
}));
vi.mock('firebase-admin/auth', () => ({ getAuth: vi.fn() }));
vi.mock('firebase-functions/v1', () => ({ logger: { error: vi.fn() } }));
vi.mock('@cloudcommerce/api', () => ({ default: apiCall }));
vi.mock('@cloudcommerce/firebase/lib/env', () => ({ default: () => ({ apiAuth }) }));
vi.mock('@cloudcommerce/firebase/lib/config', () => ({ default: { get: () => ({}) } }));

const { getCustomerToken } = await import('../src/firebase/authenticate-customer');

const customer = { _id: 'c'.repeat(24) } as any;
const docPath = `customerTokens/${customer._id}`;
const inHours = (hours: number) => new Date(Date.now() + hours * 3600 * 1000).toISOString();

describe('Customer token reuse', () => {
  beforeEach(() => {
    docs.clear();
    apiAuth.authenticationId = 'a'.repeat(24);
    apiAuth.apiKey = 'key-1';
    let count = 0;
    apiCall.mockReset();
    apiCall.mockImplementation(async () => {
      count += 1;
      return { data: { access_token: `token-${count}`, expires: inHours(24) } };
    });
  });

  test('reuses the saved token while the store credentials are the same', async () => {
    const first = await getCustomerToken(customer);
    const second = await getCustomerToken(customer);
    expect(apiCall).toHaveBeenCalledTimes(1);
    expect(second).toEqual(first);
  });

  test('issues a new token after the API key is replaced on the same account', async () => {
    await getCustomerToken(customer);
    apiAuth.apiKey = 'key-2';
    const token = await getCustomerToken(customer);
    expect(token?.access_token).toBe('token-2');
    expect(await getCustomerToken(customer)).toEqual(token);
    expect(apiCall).toHaveBeenCalledTimes(2);
  });

  test('issues a new token after the store moves to another account', async () => {
    await getCustomerToken(customer);
    apiAuth.authenticationId = 'b'.repeat(24);
    expect((await getCustomerToken(customer))?.access_token).toBe('token-2');
  });

  test('replaces tokens saved by previous versions', async () => {
    docs.set(docPath, {
      access_token: 'legacy', expires: inHours(20), customer_id: customer._id,
    });
    expect((await getCustomerToken(customer))?.access_token).toBe('token-1');
  });

  test('issues a new token when the saved one is about to expire', async () => {
    await getCustomerToken(customer);
    docs.set(docPath, { ...docs.get(docPath), expires: inHours(0.02) });
    expect((await getCustomerToken(customer))?.access_token).toBe('token-2');
  });

  test('returns only the token fields to the storefront and never saves the API key', async () => {
    await getCustomerToken(customer);
    const token = await getCustomerToken(customer);
    expect(Object.keys(token!).sort()).toEqual(['access_token', 'customer_id', 'expires']);
    expect(JSON.stringify(docs.get(docPath))).not.toContain('key-1');
  });

  test('does not issue tokens for customers with login disabled', async () => {
    expect(await getCustomerToken({ ...customer, login: false })).toBeNull();
    expect(apiCall).not.toHaveBeenCalled();
  });
});
