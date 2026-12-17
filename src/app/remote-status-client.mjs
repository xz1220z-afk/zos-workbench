// Receive only snapshots visible to the currently verified owner.
// The publisher and its signing material are never part of this browser client.
const MAX_BYTES = 128 * 1024;
const stateFor = (status,code) => {
  if (status===401 || status===403) return 'access';
  if (status===410 && code==='snapshot_expired') return 'stale';
  if (status===404 && code==='snapshot_missing') return 'pending';
  if (status===404 || (status===503 && code==='service_not_configured')) return 'setup';
  return 'unavailable';
};
function unavailable(remoteIssue) {return {remoteIssue};}
export function createRemoteStatusReader({url,anonKey,gate,fetchImpl=globalThis.fetch}) {
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(url) || !anonKey) throw Error('runtime_endpoint_invalid');
  const endpoint=new URL('/functions/v1/zos-runtime-status',url);
  const owner=gate.getState().userId;
  function authenticated() {
    const s=gate.getState();
    return Boolean(owner && s.status==='authorized' && !s.offlineReadOnly && s.userId===owner);
  }
  return async signal=>{
    if (!authenticated() || signal.aborted) return unavailable('access');
    let token;
    try {token=await gate.getAccessToken();}
    catch {return unavailable('access');}
    if (!token || signal.aborted || !authenticated()) return unavailable('access');
    try {
      const res=await fetchImpl(endpoint,{method:'GET',redirect:'error',credentials:'omit',cache:'no-store',signal,
        referrerPolicy:'no-referrer',headers:{apikey:anonKey,Authorization:'Bearer '+token}});
      if (!authenticated() || signal.aborted) return unavailable('access');
      if (Number(res.headers.get('content-length'))>MAX_BYTES) return unavailable('unavailable');
      const text=await res.text();
      if (!authenticated() || signal.aborted) return unavailable('access');
      if (text.length>MAX_BYTES || new TextEncoder().encode(text).byteLength>MAX_BYTES) return unavailable('unavailable');
      let body;
      try {body=JSON.parse(text);} catch {body=null;}
      if (!res.ok) return unavailable(stateFor(res.status,body?.error));
      if (body?.version!==1 || !body.sources || !body.fetchedAt) return unavailable('unavailable');
      return {version:1,state:body.state,fetchedAt:body.fetchedAt,sources:body.sources};
    } catch {return unavailable('unavailable');}
  };
}
