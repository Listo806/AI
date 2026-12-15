// Local-only adapters. No network or authentication storage access.
export function createDemoServices(){
 let settings={notifications:{},preferences:{},availableWorkspaces:[{id:'insurance',label:'Insurance'}]};
 let sessions=[{id:'demo-current',current:true,device:'Windows PC',browser:'Chrome',lastActiveAt:new Date().toISOString()},{id:'demo-other',device:'Windows PC',browser:'Chrome',lastActiveAt:new Date().toISOString()}];
 let security={twoFactorEnabled:false};
 const activity=[{id:'demo-activity',description:'Successful sign-in (sample)',createdAt:new Date().toISOString()}];
 const codes=['DEMO-0001','DEMO-0002'];
 const client={async request(path,options={}){
  const method=options.method||'GET'; const body=typeof options.body==='string'?JSON.parse(options.body):{};
  if(path==='/settings/me')return settings;
  if(path.startsWith('/settings/me/')&&method==='PATCH'){const key=path.split('/').pop();settings={...settings,[key]:body};return settings;}
  if(path==='/security/status')return security;
  if(path==='/security/sessions')return sessions;
  if(path.startsWith('/security/activity'))return activity;
  if(path==='/security/sessions/revoke-others'){sessions=sessions.filter(s=>s.current);return {};}
  if(path.startsWith('/security/sessions/')&&method==='DELETE'){sessions=sessions.filter(s=>s.id!==path.split('/').pop());return {};}
  if(path==='/security/2fa/setup')return {secret:'DEMO ONLY — no authenticator required'};
  if(path==='/security/2fa/confirm'){security={twoFactorEnabled:true};return {recoveryCodes:codes};}
  if(path==='/security/2fa/disable'){security={twoFactorEnabled:false};return {};}
  if(path==='/security/recovery-codes')return {recoveryCodes:codes};
  if(path==='/auth/change-password')return {};
  if(path==='/ai-center/upload')return {files:[]};
  throw new Error('This action is unavailable in the demo.');
 }};
 let chats=[];
 const agent={async getChatSessions(){return chats.map(({messages,...rest})=>rest)},async getChatSession(id){return chats.find(c=>c.id===id)||{messages:[]}},async sendChatMessage({message,sessionId}){let chat=chats.find(c=>c.id===sessionId);if(!chat){chat={id:'demo-'+Date.now(),title:message.slice(0,60),messages:[]};chats.unshift(chat);}const answer=/policy|insurance/i.test(message)?'Sample insurance workspace: 2 active policies and 1 upcoming renewal.': 'This is a simulated AI response using sample CRM data. No live action was performed.';const assistantMessage={id:'a-'+Date.now(),role:'assistant',content:answer,createdAt:new Date().toISOString()};chat.messages.push({id:'u-'+Date.now(),role:'user',content:message,createdAt:new Date().toISOString()},assistantMessage);return {sessionId:chat.id,assistantMessage};}};
 return {client,agent};
}
