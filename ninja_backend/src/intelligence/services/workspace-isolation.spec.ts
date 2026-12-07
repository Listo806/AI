import { resolveWorkspaceContext } from '../../workspaces/workspace-context';
import { EngagementTrackingService } from './engagement-tracking.service';
import { AgentPriorityFeedService } from './agent-priority-feed.service';

describe('Workspace intelligence isolation', () => {
  const active = { id: 'workspace-a', status: 'active', allowed: true, billing_allowed: true, selected: 'workspace-a' };
  const db = { query: jest.fn(), transaction: jest.fn() };
  beforeEach(() => jest.resetAllMocks());
  it('rejects expired workspace', async () => {
    db.query.mockResolvedValue({ rows: [{ ...active, billing_allowed: false }] });
    await expect(resolveWorkspaceContext(db as any, 'team-a', 'agent-a')).rejects.toThrow();
  });
  it('rejects unauthorized selection', async () => {
    db.query.mockResolvedValue({ rows: [{ ...active, selected: 'workspace-b' }] });
    await expect(resolveWorkspaceContext(db as any, 'team-a', 'agent-a')).rejects.toThrow();
  });
  it('rejects multiple instances while legacy guard is enabled', async () => {
    db.query.mockResolvedValue({ rows: [active, { ...active, id: 'workspace-b' }] });
    await expect(resolveWorkspaceContext(db as any, 'team-a', 'agent-a')).rejects.toThrow();
  });
  it('rejects priority feed for another workspace before transaction', async () => {
    db.query.mockResolvedValue({ rows: [active] });
    await expect(new AgentPriorityFeedService(db as any).getPriorityFeed('agent-a', 'team-a', 'workspace-b')).rejects.toThrow();
    expect(db.transaction).not.toHaveBeenCalled();
  });
  it('rejects engagement history for unassigned buyer', async () => {
    db.query.mockResolvedValueOnce({ rows: [active] }).mockResolvedValueOnce({ rows: [] });
    await expect(new EngagementTrackingService(db as any).getEngagementHistory('agent-a', 'buyer-b', 50, 'team-a', 'workspace-a')).rejects.toThrow();
    expect(db.query).toHaveBeenCalledTimes(2);
    expect(db.query.mock.calls[1][1]).toEqual(['agent-a', 'buyer-b', 'team-a', 'workspace-a']);
  });
  it('rejects invalid history limit before querying', async () => {
    await expect(new EngagementTrackingService(db as any).getEngagementHistory('agent-a', 'buyer-a', 101, 'team-a', 'workspace-a')).rejects.toThrow();
    expect(db.query).not.toHaveBeenCalled();
  });
});
