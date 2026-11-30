/** Sample coverage is diagnostic only; it cannot prove continuous price coverage. */
export function equityCoverageSummary(row: {positions: unknown; gaps: unknown; unavailable: unknown; breaches: unknown}) {
 const counts=[row.positions,row.gaps,row.unavailable,row.breaches].map(Number);
 if(Object.values(row).some(v=>v===null||v===undefined||typeof v==='boolean'||(typeof v==='string'&&!/^\d+$/.test(v)))||counts.some(v=>!Number.isSafeInteger(v)||v<0)) throw new Error('Invalid equity coverage counts');
 const [positions,gaps,unavailable,breaches]=counts;
 return {positions,gaps,unavailable,breaches,sampleCoverageComplete:positions>0&&gaps===0&&unavailable===0&&breaches===0,continuousCoverageVerified:false};
}

/** Observed breaches are positive evidence; gaps alone never establish a breach. */
export function equityAuditBlockers(audit: ReturnType<typeof equityCoverageSummary>): string[] {
 const reasons:string[]=[];
 if(audit.breaches>0) reasons.push('observed_drawdown_breach');
 if(audit.gaps>0||audit.positions===0) reasons.push('equity_samples_missing');
 if(audit.unavailable>0) reasons.push('equity_valuation_unavailable');
 if(!audit.continuousCoverageVerified) reasons.push('continuous_equity_unverified');
 return reasons;
}
