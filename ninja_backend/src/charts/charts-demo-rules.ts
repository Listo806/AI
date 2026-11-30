// Pure evaluation helpers; amounts are integer minor units, not floating point dollars.
export const CHALLENGE_PLANS = {
 foundation: { starting: 2500000, target: 150000, allowance: 100000, standardContracts: 5 },
 momentum: { starting: 5000000, target: 300000, allowance: 200000, standardContracts: 10 },
 apex: { starting: 10000000, target: 600000, allowance: 300000, standardContracts: 15 },
} as const;
export function trailingThreshold(starting: number, allowance: number, previous: number, qualifyingBalance: number): number {
 return Math.max(previous, Math.min(starting, qualifyingBalance - allowance));
}
export function consistency(net: number, bestDay: number): number | null {
 return net > 0 ? Math.max(0,bestDay) / net * 100 : null;
}
export function evaluationStatus(input: { breached: boolean; equity: number; threshold: number; net: number; target: number; bestDay: number; flat: boolean; checksPassed: boolean }) {
 if (input.breached || input.equity <= input.threshold) return 'breached';
 if (input.net < input.target) return 'in_progress';
 if (!input.flat || !input.checksPassed || input.bestDay * 5 > input.net * 2) return 'target_reached_pending_checks';
 return 'passed';
}
