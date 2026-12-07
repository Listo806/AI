import { assertWorkspaceAssignee, resolveWorkspaceContext } from './workspace-context';
import { DatabaseService } from '../database/database.service';
const mock = (rows: any[]) => ({query: jest.fn().mockResolvedValue({rows})}) as unknown as DatabaseService;
describe('workspace authorization', () => {
  it('rejects a nonmember assignee', async () => {
    await expect(assertWorkspaceAssignee(mock([]), 'team', 'instance', 'other', 'actor')).rejects.toThrow();
  });
  it('checks the exact instance and account', async () => {
    const db = mock([{id: 'member'}]);
    await assertWorkspaceAssignee(db, 'team', 'instance', 'member', 'actor');
    expect(db.query).toHaveBeenCalledWith(expect.any(String), ['team','instance','member']);
  });
  it('rejects personal assignment to another user', async () => {
    await expect(assertWorkspaceAssignee(mock([]), null, null, 'other', 'actor')).rejects.toThrow();
  });
  it('rejects an unauthorized selection without fallback', async () => {
    await expect(resolveWorkspaceContext(mock([{id:'a',status:'active',allowed:true,selected:'b'}]), 'team','actor',false)).rejects.toThrow();
  });
});
