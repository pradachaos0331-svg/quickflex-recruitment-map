// Server-only NAVER OAuth/session helpers. Existing D1 columns are reused.
export const HOST="https://recruit-posting-test.pages.dev";
export const REMEMBER_TTL=7*24*60*60;
const MAX_ACCESS_TTL=3600, REFRESH_WINDOW=45_000, LOCK_TTL=30_000, RETRY_TTL=15_000;
const enc=new TextEncoder(),dec=new TextDecoder();
export const cookie=(name,v,age)=>"__Host-"+name+"="+v+"; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age="+age;
export const readCookie=(req,name)=>req.headers.get("Cookie")?.match(new RegExp("(?:^|;\\s*)__Host-"+name+"=([a-f0-9]{64})(?:;|$)"))?.[1];
export const random=()=>Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,"0")).join("");
export const hash=async s=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",enc.encode(s))),x=>x.toString(16).padStart(2,"0")).join("");
export const accountHash=(env,id)=>hash("naver:"+env.NAVER_CLIENT_ID+":"+id);
export const configured=env=>!!(env.NAVER_CLIENT_ID&&env.NAVER_CLIENT_SECRET&&env.AUTH_DB&&env.SESSION_ENCRYPTION_KEY?.length>=32);
export function accessTtl(value){const n=Math.floor(Number(value));return Number.isFinite(n)&&n>0?Math.min(MAX_ACCESS_TTL,n):0;}
const keyFor=(secret,usage)=>crypto.subtle.digest("SHA-256",enc.encode(secret)).then(raw=>crypto.subtle.importKey("raw",raw,{name:"AES-GCM"},false,[usage]));
export async function seal(data,secret,id){
 const iv=crypto.getRandomValues(new Uint8Array(12));
 const p=enc.encode(typeof data==="string"?data:"v2:"+JSON.stringify(data));
 const encrypted=new Uint8Array(await crypto.subtle.encrypt({name:"AES-GCM",iv,additionalData:enc.encode(id)},await keyFor(secret,"encrypt"),p));
 // Avoid argument-size issues; never disclose the ciphertext or credentials.
 let bytes="";for(const n of iv)bytes+=String.fromCharCode(n);for(const n of encrypted)bytes+=String.fromCharCode(n);return btoa(bytes);
}
async function open(blob,secret,id,expiresAt){
 const bytes=Uint8Array.from(atob(blob),c=>c.charCodeAt(0));
 const text=dec.decode(await crypto.subtle.decrypt({name:"AES-GCM",iv:bytes.slice(0,12),additionalData:enc.encode(id)},await keyFor(secret,"decrypt"),bytes.slice(12)));
 // Existing one-hour sessions remain usable; only a fresh opt-in login can add refresh capability.
 if(!text.startsWith("v2:"))return {access:text,refresh:null,accessExpiresAt:expiresAt,account:null,remembered:false};
 const data=JSON.parse(text.slice(3));
 if(!data||typeof data.access!=="string"||!data.access||!Number.isFinite(data.accessExpiresAt)||!/^[a-f0-9]{64}$/.test(data.account)||!(data.refresh===null||typeof data.refresh==="string"))throw Error("session format");
 return data;
}
export async function createSession(env,token,memberId,remember,oldSid){
 const ttl=accessTtl(token.expires_in);if(!ttl||typeof token.access_token!=="string"||!token.access_token)throw Error("token");
 const refresh=remember&&typeof token.refresh_token==="string"&&token.refresh_token?token.refresh_token:null;
 const age=refresh?REMEMBER_TTL:ttl, sid=random(), id=await hash(sid), now=Date.now(), expiresAt=now+age*1000;
 const data={access:token.access_token,refresh,accessExpiresAt:now+ttl*1000,account:await accountHash(env,memberId),remembered:!!refresh};
 const blob=await seal(data,env.SESSION_ENCRYPTION_KEY,id);
 await env.AUTH_DB.prepare("INSERT INTO auth_sessions(session_hash,encrypted_token,created_at,expires_at) VALUES(?,?,?,?)").bind(id,blob,now,expiresAt).run();
 await env.AUTH_DB.prepare("DELETE FROM auth_sessions WHERE expires_at<=? OR session_hash=?").bind(now,oldSid?await hash(oldSid):"").run();
 return {sid,age};
}
export async function loadSession(request,env){
 const sid=readCookie(request,"recruit_session");if(!sid)return null;
 const id=await hash(sid);
 const row=await env.AUTH_DB.prepare("SELECT encrypted_token,expires_at FROM auth_sessions WHERE session_hash=? AND expires_at>?").bind(id,Date.now()).first();
 if(!row||!Number.isFinite(Number(row.expires_at))||Number(row.expires_at)<=Date.now())return null;
 try{
 const data=await open(row.encrypted_token,env.SESSION_ENCRYPTION_KEY,id,Number(row.expires_at));
 if(!data.access)return null;
 return {id,blob:row.encrypted_token,expiresAt:Number(row.expires_at),data,tag:await hash("recruit-ui:"+sid)};
 }catch{return null;}
}
export function sameSession(request,s,requireForNew=false){const expected=request.headers.get("X-Recruit-Session");return expected?expected===s.tag:!requireForNew||!s.data.account;}
const absent={status:"missing"}, rejected={status:"rejected"}, unavailable={status:"unavailable"};
async function replace(env,s,data){
 const blob=await seal(data,env.SESSION_ENCRYPTION_KEY,s.id);
 const result=await env.AUTH_DB.prepare("UPDATE auth_sessions SET encrypted_token=? WHERE session_hash=? AND encrypted_token=? AND expires_at>?").bind(blob,s.id,s.blob,Date.now()).run();
 return result.meta?.changes===1?{...s,blob,data}:null;
}
async function discard(env,s){
 // Exact-blob compare prevents deleting a newer refresh or resurrecting a logged-out session.
 await env.AUTH_DB.prepare("DELETE FROM auth_sessions WHERE session_hash=? AND encrypted_token=?").bind(s.id,s.blob).run();
}
async function latest(request,env,s){
 const next=await loadSession(request,env);
 if(!next)return absent;
 if(next.blob!==s.blob&&!(next.data.lockUntil>Date.now())&&!(next.data.retryAfter>Date.now())&&next.data.accessExpiresAt>Date.now())return {status:"ok",session:next};
 return unavailable;
}
async function rotate(request,env,s){
 if(!s.data.refresh)return rejected;
 const now=Date.now();
 if(s.expiresAt<=now)return absent;
 if(s.data.lockUntil>now||s.data.retryAfter>now)return latest(request,env,s);
 const locked=await replace(env,s,{...s.data,lockUntil:now+LOCK_TTL,retryAfter:0});
 if(!locked)return latest(request,env,s);
 // Only the winner of the D1 compare-and-swap may call the token endpoint.
 try{
 const body=new URLSearchParams({grant_type:"refresh_token",client_id:env.NAVER_CLIENT_ID,client_secret:env.NAVER_CLIENT_SECRET,refresh_token:s.data.refresh});
 const response=await fetch("https://nid.naver.com/oauth2.0/token",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body,redirect:"error",signal:AbortSignal.timeout(12_000)});
 const t=await response.json();
 if(t.error==="invalid_grant"||t.error==="invalid_token"){
 await discard(env,locked);return rejected;
 }
 const ttl=accessTtl(t.expires_in);
 if(!response.ok||!ttl||typeof t.access_token!=="string"||!t.access_token)throw Error("refresh unavailable");
 const data={...s.data,access:t.access_token,refresh:typeof t.refresh_token==="string"&&t.refresh_token?t.refresh_token:s.data.refresh,accessExpiresAt:Date.now()+ttl*1000,lockUntil:0,retryAfter:0};
 const updated=await replace(env,locked,data);
 return updated?{status:"ok",session:updated}:latest(request,env,locked);
 }catch{
 // Preserve the session on transient failures; don't loop, don't force logout.
 await replace(env,locked,{...s.data,lockUntil:0,retryAfter:Date.now()+RETRY_TTL});
 return unavailable;
 }
}
async function profile(token){
 try{
 const response=await fetch("https://openapi.naver.com/v1/nid/me",{headers:{Authorization:"Bearer "+token},redirect:"error",signal:AbortSignal.timeout(12_000)});
 if(response.status===401)return {status:"unauthorized"};
 if(response.status===403)return rejected;
 if(!response.ok)return unavailable;
 const data=await response.json();
 if(data.resultcode==="024"||data.resultcode==="028")return rejected;
 if(data.resultcode!=="00"||typeof data.response?.id!=="string"||!data.response.id)return unavailable;
 return {status:"ok",memberId:data.response.id};
 }catch{return unavailable;}
}
export async function verifiedSession(request,env,existing){
 try{
 let s=existing===undefined?await loadSession(request,env):existing;if(!s)return absent;
 if(!sameSession(request,s))return {status:"changed"};
 let rotated=false;
 if(s.data.refresh&&(s.data.accessExpiresAt<=Date.now()+REFRESH_WINDOW||s.data.lockUntil>Date.now())){
 const refresh=await rotate(request,env,s);if(refresh.status!=="ok")return refresh;s=refresh.session;rotated=true;
 }
 if(s.data.accessExpiresAt<=Date.now())return rejected;
 let result=await profile(s.data.access);
 if(result.status==="unauthorized"&&s.data.refresh&&!rotated){
 const refresh=await rotate(request,env,s);if(refresh.status!=="ok")return refresh;s=refresh.session;
 result=await profile(s.data.access);
 }
 if(result.status==="unauthorized"||result.status==="rejected"){await discard(env,s);return rejected;}
 if(result.status!=="ok")return result;
 const account=await accountHash(env,result.memberId);
 if(s.data.account&&account!==s.data.account){await discard(env,s);return rejected;}
 // After an upstream request, ensure logout/expiry did not remove this session.
 const current=await loadSession(request,env);
 if(!current)return absent;
 if(current.blob!==s.blob)return unavailable;
 return {status:"ok",session:s,account,access:s.data.access};
 }catch{return unavailable;}
}
export function sessionError(result){switch(result.status){case "missing":return {error:"login required",status:401};case "changed":return {error:"session_changed",status:409};case "rejected":return {error:"naver_token_rejected",status:401};default:return {error:"naver_profile_unavailable",status:503};}}
