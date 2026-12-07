import { createHash } from 'crypto';
import { ForbiddenException } from '@nestjs/common';
export function scopedAssistSession(scope: {teamId:string;workspaceInstanceId:string}, userId:string, supplied?:string):string {
  const prefix = `crm:${createHash('sha256').update(JSON.stringify([scope.teamId,scope.workspaceInstanceId,userId])).digest('hex')}:`;
  const value = supplied?.trim();
  if (value?.startsWith('crm:')) {
    if (!value.startsWith(prefix) || !/^[a-f0-9]{32}$/.test(value.slice(prefix.length))) throw new ForbiddenException('Conversation session belongs to another scope or is obsolete');
    return value;
  }
  return prefix + createHash('sha256').update(value || 'default').digest('hex').slice(0,32);
}
