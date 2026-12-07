import { DealsService } from './deals.service';
import { NotFoundException } from '@nestjs/common';

describe('DealsService workspace isolation', () => {
  const team = 'team-a';
  const user = 'user-a';
  const selected = 'workspace-a';
  const other = 'workspace-b';
  const setup = () => {
    const query = jest.fn().mockResolvedValueOnce({ rows: [
      { id: selected, selected, status: 'active', allowed: true },
      { id: other, selected, status: 'active', allowed: true },
    ] });
    return { query, service: new DealsService({ query } as any) };
  };
  it('lists only the selected workspace even when both are allowed', async () => {
    const { query, service } = setup();
    query.mockResolvedValueOnce({ rows: [] });
    await service.findAll(user, team, 'agent');
    expect(query.mock.calls[1][0]).toContain('workspace_instance_id=$2');
    expect(query.mock.calls[1][1]).toEqual([team, selected]);
  });
  it('does not delete an inaccessible deal', async () => {
    const { query, service } = setup();
    query.mockResolvedValueOnce({ rows: [] });
    await expect(service.remove('foreign-deal', user, team, 'agent')).rejects.toBeInstanceOf(NotFoundException);
    expect(query).toHaveBeenCalledTimes(2);
    expect(query.mock.calls[1][1]).toEqual(['foreign-deal', team, selected]);
  });
});
