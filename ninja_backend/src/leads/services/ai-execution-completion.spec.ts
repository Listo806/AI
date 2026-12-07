import { completeExecution } from './ai-execution-completion';
// In-memory simulation of the conditional UPDATE, not a PostgreSQL concurrency test.
function fixture() {
  let ready = true; let count = 0;
  const client = { query: async (sql: string, params: any[]) => {
    if (sql.startsWith('UPDATE')) { if (!ready || params[1] !== 'team') return {rows: []}; ready = false; return {rows: [{execution_id: 'exec'}]}; }
    count++; return {rows: []};
  }};
  return {client, count: () => count, rollback: () => {ready = true; count = 0;}};
}
describe('execution completion', () => {
  it('counts a successful completion once', async () => { const f = fixture(); expect(await completeExecution(f.client,'exec','team',10)).toBe(true); expect(f.count()).toBe(1); });
  it('does not count a repeated completion', async () => { const f = fixture(); await completeExecution(f.client,'exec','team',10); expect(await completeExecution(f.client,'exec','team',10)).toBe(false); expect(f.count()).toBe(1); });
  it('simulates competing completion attempts', async () => { const f = fixture(); const results = await Promise.all([completeExecution(f.client,'exec','team',10),completeExecution(f.client,'exec','team',10)]); expect(results.filter(Boolean).length).toBe(1); expect(f.count()).toBe(1); });
  it('allows recovery after simulated rollback', async () => { const f = fixture(); await completeExecution(f.client,'exec','team',10); f.rollback(); expect(await completeExecution(f.client,'exec','team',10)).toBe(true); expect(f.count()).toBe(1); });
  it('does not complete another team execution', async () => { const f = fixture(); expect(await completeExecution(f.client,'exec','other',10)).toBe(false); expect(f.count()).toBe(0); });
  it('rejects invalid token count before writes', async () => { const f = fixture(); let rejected = false; try { await completeExecution(f.client,'exec','team',-1); } catch { rejected = true; } expect(rejected).toBe(true); expect(f.count()).toBe(0); });
});
