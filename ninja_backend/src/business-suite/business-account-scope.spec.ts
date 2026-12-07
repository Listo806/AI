import { resolveBusinessAccountScope } from './business-account-scope';

describe('Business Suite account boundary', () => {
  const user = { id: 'owner', teamId: 'account' };
  const db = (rows: any[]) => ({ query: jest.fn().mockResolvedValue({ rows }) }) as any;
  it('restricts queries to one authorized account', async () => {
    const database = db([{ id: 'account', total: 1, allowed: 1 }]);
    await expect(resolveBusinessAccountScope(database, user)).resolves.toEqual(['account']);
    expect(database.query.mock.calls[0][1]).toEqual(['owner', 'account']);
  });
  it('rejects missing, multiple or unauthorized workspaces and ambiguous accounts', async () => {
    for (const rows of [[], [{ id: 'account', total: 2, allowed: 1 }], [{ id: 'account', total: 1, allowed: 0 }], [{ id: 'a', total: 1, allowed: 1 }, { id: 'b', total: 1, allowed: 1 }]]) {
      await expect(resolveBusinessAccountScope(db(rows), user)).rejects.toThrow();
    }
  });
  it('preserves super admin account access without a purchase', async () => {
    const database = db([]);
    await expect(resolveBusinessAccountScope(database, { ...user, internalRole: 'super_admin' })).resolves.toEqual(['account']);
    expect(database.query).not.toHaveBeenCalled();
  });
});
