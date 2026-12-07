/**
 * Shared SQL fragments for scoping rows via leads (team + personal leads without team).
 * Alias `l` must be the leads table.
 */
export function leadScopeWhereClause(
  isGlobal: boolean,
  teamIds: string[],
  userId: string,
  paramOffset: number,
  workspaceIds: string[] = [],
): { clause: string; nextParamIndex: number; params: string[] } {
  if (isGlobal) {
    return { clause: 'TRUE', nextParamIndex: paramOffset, params: [] };
  }
  if (teamIds.length > 0) {
    if (teamIds.length !== workspaceIds.length) {
      return { clause: 'FALSE', nextParamIndex: paramOffset, params: [] };
    }
    const pairs = teamIds.map((_, i) => `(l.team_id = $${paramOffset + i * 2} AND l.workspace_instance_id = $${paramOffset + i * 2 + 1})`);
    return {
      clause: `(${pairs.join(' OR ')})`,
      nextParamIndex: paramOffset + teamIds.length * 2,
      params: teamIds.flatMap((id, i) => [id, workspaceIds[i]]),
    };
  }
  return {
    clause: `l.team_id IS NULL AND l.created_by = $${paramOffset}`,
    nextParamIndex: paramOffset + 1,
    params: [userId],
  };
}
