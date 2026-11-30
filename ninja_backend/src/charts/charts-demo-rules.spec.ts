import { trailingThreshold, consistency, evaluationStatus } from './charts-demo-rules';
describe('demo challenge rules', () => {
 it('trails only upwards and caps at starting balance', () => {
 expect(trailingThreshold(2500000,100000,2400000,2540000)).toBe(2440000);
 expect(trailingThreshold(2500000,100000,2440000,2500000)).toBe(2440000);
 expect(trailingThreshold(2500000,100000,2440000,2700000)).toBe(2500000);
 });
 it('does not show consistency for nonpositive profit',()=>expect(consistency(0,100)).toBeNull());
 it('requires flat account and consistency; breach persists',()=>{
 const x={breached:false,equity:2600000,threshold:2400000,net:150000,target:150000,bestDay:60000,flat:true,checksPassed:true};
 expect(evaluationStatus(x)).toBe('passed');
 expect(evaluationStatus({...x,bestDay:60001})).toBe('target_reached_pending_checks');
 expect(evaluationStatus({...x,flat:false})).toBe('target_reached_pending_checks');
 expect(evaluationStatus({...x,breached:true})).toBe('breached');
 });
});
