// Caller must own an open transaction; rollback both writes on failure.
export async function completeExecution(client: { query: (sql: string, params: any[]) => Promise<{rows: any[]}> }, executionId: string, teamId: string, tokens: number): Promise<boolean> {
  if (!Number.isSafeInteger(tokens) || tokens < 0) throw new Error('Invalid AI token count');
  const completed = await client.query(`UPDATE workspace_ai_execution_ledger SET status='completed',updated_at=now(),last_reconciled_at=now(),reconciliation_state='recorded' WHERE execution_id=$1 AND team_id=$2 AND status='response_ready' AND response IS NOT NULL RETURNING execution_id`, [executionId, teamId]);
  if (!completed.rows.length) return false;
  await client.query(`INSERT INTO ai_rate_limits(team_id,request_count,token_count,window_start,updated_at) VALUES($1,1,$2,date_trunc('minute',now()),now()) ON CONFLICT(team_id,window_start) DO UPDATE SET request_count=ai_rate_limits.request_count+1,token_count=ai_rate_limits.token_count+$2,updated_at=now()`, [teamId,tokens]);
  return true;
}
