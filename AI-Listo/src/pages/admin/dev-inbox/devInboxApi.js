import apiClient from '../../../api/apiClient';

const DEV_TOKEN = 'cortexa_dev_inbox_session';
export const getDevToken = () => sessionStorage.getItem(DEV_TOKEN);
export const setDevToken = token => token ? sessionStorage.setItem(DEV_TOKEN, token) : sessionStorage.removeItem(DEV_TOKEN);

// Read JWT identity only to prevent a stale UI from sending a request under
// a newly signed-in Admin's token. This is not an auth decision: the server
// still verifies the signature, session, internal role and every owner ID.
function jwtUserId(token) {
  try {
    const payload=token.split('.')[1].replace(/-/g,'+').replace(/_/g,'/');
    return JSON.parse(atob(payload.padEnd(Math.ceil(payload.length/4)*4,'='))).id;
  } catch { return null; }
}
function changedSession() {
  const e=new Error('Admin session changed or expired. Sign in again.');
  e.status=401;
  return e;
}
const readAccess=()=>localStorage.getItem('listo_access_token');
const readRefresh=()=>localStorage.getItem('listo_refresh_token');
const base=()=>apiClient.baseUrl.replace(/\/$/,'');
function adminToken(expectedAdminId) {
  const token=readAccess();
  if(!expectedAdminId||!token||jwtUserId(token)!==expectedAdminId)throw changedSession();
  return token;
}
let refreshPending;
async function refreshAdmin(expectedAdminId,failedAccess) {
  // Another request may have already refreshed the same identity.
  if(adminToken(expectedAdminId)!==failedAccess)return;
  const refresh=readRefresh();
  if(!refresh||jwtUserId(refresh)!==expectedAdminId)throw changedSession();
  if(refreshPending?.refresh===refresh)return refreshPending.promise;
  const pending={refresh,promise:null};
  pending.promise=(async()=>{
    const res=await fetch(base()+'/auth/refresh',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({refreshToken:refresh}),cache:'no-store',credentials:'omit'});
    if(!res.ok)throw changedSession();
    const data=await res.json();
    // Do not overwrite a new login/logout with an older refresh response.
    if(readRefresh()!==refresh||adminToken(expectedAdminId)!==failedAccess)return;
    if(jwtUserId(data.accessToken)!==expectedAdminId||jwtUserId(data.refreshToken)!==expectedAdminId)throw changedSession();
    apiClient.setTokens(data.accessToken,data.refreshToken);
  })().finally(()=>{if(refreshPending===pending)refreshPending=null;});
  refreshPending=pending;
  return pending.promise;
}

export async function inboxRequest(mode, path, { method = 'GET', body, signal, binary = false, expectedAdminId, keepalive = false } = {}) {
  const isPublic = mode === 'public';
  const make = token => {
    const headers = token ? { Authorization: 'Bearer ' + token } : {};
    if (body !== undefined && !(body instanceof FormData)) headers['Content-Type'] = 'application/json';
    return fetch(base() + '/dev-inbox' + path, {
      method, headers, body: body === undefined || body instanceof FormData ? body : JSON.stringify(body),
      cache: 'no-store', signal, credentials: 'omit', keepalive,
    });
  };
  const token=isPublic?null:mode==='admin'?adminToken(expectedAdminId):getDevToken();
  let res=await make(token);
  if(mode==='admin')adminToken(expectedAdminId);
  if(mode==='admin'&&res.status===401&&!signal?.aborted&&!keepalive){
    try {
      await refreshAdmin(expectedAdminId,token);
      res=await make(adminToken(expectedAdminId));
    } catch { /* Preserve original 401; never retry with a different identity. */ }
  }
  if(mode==='admin')adminToken(expectedAdminId);
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    const e = new Error(Array.isArray(data.message) ? data.message.join('; ') : data.message || 'Request failed (' + res.status + ')');
    e.status = res.status;
    const safe=v=>typeof v==='string'&&/^[a-zA-Z0-9_.:-]{1,120}$/.test(v)?v:undefined;
    e.code=safe(data.code);e.requestId=safe(data.requestId);
    if(path==='/transcribe')console.warn('Dev Inbox transcription failed',{status:e.status,code:e.code,requestId:e.requestId});
    throw e;
  }
  const data=await (binary?res.blob():res.json());
  if(mode==='admin')adminToken(expectedAdminId);
  return data;
}
