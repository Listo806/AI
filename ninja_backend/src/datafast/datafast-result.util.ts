/** Dataweb guide tables 5-7: never equate test approvals with a live debit. */
export function datafastResultCode(result: any): string | null {
  const code = result?.result?.code;
  return typeof code === 'string' && /^\d{3}\.\d{3}\.\d{3}$/.test(code) ? code : null;
}

export function approvedDatafastCode(environment: string, phase: number | null, code: string | null): boolean {
  if (environment === 'production') return code === '000.000.000';
  if (environment !== 'sandbox') return false;
  return (phase === 1 && code === '000.100.110') || (phase === 2 && code === '000.100.112');
}
