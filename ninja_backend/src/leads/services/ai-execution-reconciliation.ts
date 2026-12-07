// Evidence is scoped to the exact execution, user, account and action.
export function executionEventKey(workspaceId: string, userId: string, executionId: string): string {
  return `${workspaceId}:${userId}:writing:lead-ai:${executionId}`;
}
export type SettlementEvidence = 'recorded' | 'missing' | 'conflict';
export function classifySettlement(unlimited: boolean, usageCount: number, chargeCount: number, receiptCount = 0): SettlementEvidence {
  if (receiptCount > 1 || (receiptCount > 0 && (unlimited || usageCount > 0 || chargeCount > 0))) return 'conflict';
  if (receiptCount === 1) return 'recorded';
  if (usageCount > 1 || chargeCount > 1 || (unlimited ? chargeCount > 0 : usageCount > 0)) return 'conflict';
  return (unlimited ? usageCount : chargeCount) === 1 ? 'recorded' : 'missing';
}
export const settlementEvidenceSql = `SELECT
 (SELECT count(*)::int FROM workspace_ai_usage_events WHERE team_id=$1 AND workspace_instance_id=$2 AND user_id=$3 AND action='writing' AND event_key=$4) AS usage_count,
 (SELECT count(*)::int FROM ai_unit_ledger WHERE team_id=$1 AND user_id=$3 AND action_type='writing' AND outcome='success' AND metadata->>'workspaceInstanceId'=$2::uuid::text AND metadata->>'workspaceEventKey'=$4) AS charge_count,
 (SELECT count(*)::int FROM workspace_ai_settlement_receipts WHERE team_id=$1 AND workspace_instance_id=$2 AND user_id=$3 AND action='writing' AND event_key=$4) AS receipt_count`;
