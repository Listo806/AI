import { challengePassingCandidate, verifiedPassing } from './charts-demo-challenge';
export type PassingInput = Parameters<typeof challengePassingCandidate>[0];
/** Evidence must be supplied by a trusted independent verifier, not the trading client. */
export function automaticPassAllowed(input: PassingInput, evidence: {continuousEquityVerified:boolean;calendarVerified:boolean;executionVerified:boolean;revisionMatches:boolean;observedBreach:boolean}|null):boolean {
 try {
  return evidence!==null && evidence.continuousEquityVerified===true && evidence.calendarVerified===true && evidence.executionVerified===true && evidence.revisionMatches===true && evidence.observedBreach===false && challengePassingCandidate(input) && verifiedPassing({...input,historyVerified:true});
 } catch { return false; }
}
