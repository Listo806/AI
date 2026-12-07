import { classifySettlement, executionEventKey } from './ai-execution-reconciliation';
describe('AI execution reconciliation', () => {
  it('accepts a no-charge receipt', () => expect(classifySettlement(false,0,0,1)).toBe('recorded'));
  it('rejects a receipt and charge together', () => expect(classifySettlement(false,0,1,1)).toBe('conflict'));
  it('rejects a receipt for workspace unlimited usage', () => expect(classifySettlement(true,0,0,1)).toBe('conflict'));
  it('reuses a committed metered charge after a crash', () => expect(classifySettlement(false, 0, 1)).toBe('recorded'));
  it('reuses a committed unlimited usage event', () => expect(classifySettlement(true, 1, 0)).toBe('recorded'));
  it('requires settlement when evidence is missing', () => expect(classifySettlement(false, 0, 0)).toBe('missing'));
  it('blocks duplicate charge evidence', () => expect(classifySettlement(false, 0, 2)).toBe('conflict'));
  it('blocks inconsistent entitlement evidence', () => expect(classifySettlement(true, 1, 1)).toBe('conflict'));
  it('uses the same key as settleWorkspaceUser', () => expect(executionEventKey('w','u','e')).toBe('w:u:writing:lead-ai:e'));
});
