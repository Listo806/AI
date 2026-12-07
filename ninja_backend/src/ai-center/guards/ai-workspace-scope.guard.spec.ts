import { AiWorkspaceScopeGuard } from './ai-workspace-scope.guard';
import { DatabaseService } from '../../database/database.service';
import { ExecutionContext, ForbiddenException } from '@nestjs/common';
const context = (query: any = {}) => ({switchToHttp: () => ({getRequest: () => ({user: {id:'user',teamId:'team'},query})})}) as ExecutionContext;
const row = {id:'instance',status:'active',allowed:true,selected:null};
const setup = (rows: any[], typeRows: any[] = []) => {
  const query = jest.fn().mockResolvedValueOnce({rows}).mockResolvedValueOnce({rows:typeRows});
  return {guard:new AiWorkspaceScopeGuard({query} as unknown as DatabaseService),query};
};
describe('AI workspace boundary', () => {
  it('allows an authorized single instance', async () => expect(setup([row]).guard.canActivate(context())).resolves.toBe(true));
  it('blocks account-wide AI for multiple instances', async () => expect(setup([row,{...row,id:'other'}]).guard.canActivate(context())).rejects.toBeInstanceOf(ForbiddenException));
  it('blocks revoked membership', async () => expect(setup([{...row,allowed:false}]).guard.canActivate(context())).rejects.toBeInstanceOf(ForbiddenException));
  it('blocks mismatched workspace type', async () => expect(setup([row]).guard.canActivate(context({workspace_id:'other'}))).rejects.toBeInstanceOf(ForbiddenException));
  it('checks matching type against authorized instance', async () => {
    const {guard,query}=setup([row],[{}]);
    await expect(guard.canActivate(context({workspace_id:'business'}))).resolves.toBe(true);
    expect(query.mock.calls[1][1]).toEqual(['team','instance','business']);
  });
  it('rejects repeated workspace parameters', async () => expect(setup([row]).guard.canActivate(context({workspace_id:['a','b']}))).rejects.toBeInstanceOf(ForbiddenException));
});
