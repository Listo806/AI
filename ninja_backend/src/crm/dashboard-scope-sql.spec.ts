import { leadScopeWhereClause } from './dashboard-scope-sql';
describe('dashboard workspace scope', () => {
  it('binds each account to its selected workspace without personal records', () => {
    const result = leadScopeWhereClause(false, ['a','b'], 'user', 3, ['x','y']);
    expect(result.params).toEqual(['a','x','b','y']);
    expect(result.clause).toBe('((l.team_id = $3 AND l.workspace_instance_id = $4) OR (l.team_id = $5 AND l.workspace_instance_id = $6))');
    expect(result.nextParamIndex).toBe(7);
  });
  it('fails closed for missing workspace selection', () => {
    expect(leadScopeWhereClause(false,['a'],'user',1,[]).clause).toBe('FALSE');
  });
  it('preserves personal-only scope without accounts', () => {
    expect(leadScopeWhereClause(false,[],'user',1).params).toEqual(['user']);
  });
  it('preserves platform global scope', () => {
    expect(leadScopeWhereClause(true,[],'admin',1).clause).toBe('TRUE');
  });
});
