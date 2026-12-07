import { scopedAssistSession } from './conversation-assist-scope';
describe('scopedAssistSession', () => {
  const scope = {teamId:'a',workspaceInstanceId:'w'};
  it('round trips a scoped session', () => {
    const id = scopedAssistSession(scope,'u','client');
    expect(scopedAssistSession(scope,'u',id)).toBe(id);
  });
  it('rejects another workspace', () => {
    expect(() => scopedAssistSession({...scope,workspaceInstanceId:'other'},'u',scopedAssistSession(scope,'u'))).toThrow();
  });
  it('rejects another account and user', () => {
    const id = scopedAssistSession(scope,'u');
    expect(() => scopedAssistSession({...scope,teamId:'b'},'u',id)).toThrow();
    expect(() => scopedAssistSession(scope,'v',id)).toThrow();
  });
});
