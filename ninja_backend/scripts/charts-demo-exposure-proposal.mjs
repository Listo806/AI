// Proposed internal risk unit, NOT a futures contract conversion or approval.
// Input: verified contract size and USD price per underlying unit at a fixed review timestamp.
export function proposeExposure({contractSize,usdUnitPrice,referenceUsd}) {
 for(const n of [contractSize,usdUnitPrice,referenceUsd]) if(typeof n!=='number'||!Number.isFinite(n)||n<=0) throw Error('Positive verified inputs required');
 const ratio=contractSize*usdUnitPrice/referenceUsd;
 if(!Number.isFinite(ratio)||ratio<=0)throw Error('Invalid ratio');
 return {proposedWeight:Math.ceil(ratio*10000)/10000,approved:false,method:'fixed USD notional risk unit; not futures equivalence'};
}
