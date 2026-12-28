const HOST="https://recruit-posting-test.pages.dev";
const CALLBACK=HOST+"/api/naver/callback";
const headers={"Cache-Control":"no-store","Referrer-Policy":"no-referrer","X-Content-Type-Options":"nosniff"};
const cookie=(name,v,age)=>"__Host-"+name+"="+v+"; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age="+age;
const read=(req,name)=>req.headers.get("Cookie")?.match(new RegExp("(?:^|;\\s*)__Host-"+name+"=([a-f0-9]{64})(?:;|$)"))?.[1];
const random=()=>Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,"0")).join("");
const enc=new TextEncoder();
const hash=async s=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",enc.encode(s))),x=>x.toString(16).padStart(2,"0")).join("");
const json=(v,status=200)=>new Response(JSON.stringify(v),{status,headers:{...headers,"Content-Type":"application/json; charset=utf-8"}});
function redirect(url,...cookies){const h=new Headers({...headers,Location:url});for(const c of cookies)h.append("Set-Cookie",c);return new Response(null,{status:303,headers:h});}
async function encrypt(token,secret,id){const key=await crypto.subtle.importKey("raw",await crypto.subtle.digest("SHA-256",enc.encode(secret)),{name:"AES-GCM"},false,["encrypt"]);const iv=crypto.getRandomValues(new Uint8Array(12));const data=new Uint8Array(await crypto.subtle.encrypt({name:"AES-GCM",iv,additionalData:enc.encode(id)},key,enc.encode(token)));return btoa(String.fromCharCode(...iv,...data));}

async function account(request,env){
 const sid=read(request,"recruit_session");if(!sid)return null;
 const id=await hash(sid);
 const row=await env.AUTH_DB.prepare("SELECT encrypted_token FROM auth_sessions WHERE session_hash=? AND expires_at>?").bind(id,Date.now()).first();if(!row)return null;
 const bytes=Uint8Array.from(atob(row.encrypted_token),c=>c.charCodeAt(0));
 const key=await crypto.subtle.importKey("raw",await crypto.subtle.digest("SHA-256",enc.encode(env.SESSION_ENCRYPTION_KEY)),{name:"AES-GCM"},false,["decrypt"]);
 const token=new TextDecoder().decode(await crypto.subtle.decrypt({name:"AES-GCM",iv:bytes.slice(0,12),additionalData:enc.encode(id)},key,bytes.slice(12)));
 const res=await fetch("https://openapi.naver.com/v1/nid/me",{headers:{Authorization:"Bearer "+token}});
 const data=await res.json();if(!res.ok||data.resultcode!=="00"||!data.response?.id)return null;
 return hash("naver:"+env.NAVER_CLIENT_ID+":"+data.response.id);
}
const fields=["company_name","representative","business_address","contact_phone","qualifications"];
async function company(request,env,write){
 try{
 const id=await account(request,env);if(!id)return json({error:"login required"},401);
 if(!write){const profile=await env.AUTH_DB.prepare("SELECT company_name,representative,business_address,contact_phone,qualifications FROM company_profiles WHERE account_hash=?").bind(id).first();return json({profile:profile||null});}
 const data=await request.json();
 if(data.delete===true){await env.AUTH_DB.prepare("DELETE FROM company_profiles WHERE account_hash=?").bind(id).run();return json({ok:true});}
 const values=fields.map(k=>typeof data[k]==="string"?data[k].trim():"");
 if(values.some(v=>!v||v.length>500))return json({error:"invalid fields"},400);
 await env.AUTH_DB.prepare("INSERT INTO company_profiles(account_hash,company_name,representative,business_address,contact_phone,qualifications,updated_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(account_hash) DO UPDATE SET company_name=excluded.company_name,representative=excluded.representative,business_address=excluded.business_address,contact_phone=excluded.contact_phone,qualifications=excluded.qualifications,updated_at=excluded.updated_at").bind(id,...values,Date.now()).run();return json({ok:true});
 }catch{return json({error:"profile unavailable"},503);}
}

const draftFields=["title","body","region","count","qualifications","contact_phone","rest","assignment","shift","company_name","representative","business_address"];
async function drafts(request,env,write){
 try{
 const id=await account(request,env);if(!id)return json({error:"login required"},401);
 if(!write){const rows=await env.AUTH_DB.prepare("SELECT draft_id,title,updated_at,CASE WHEN json_valid(payload) THEN json_extract(payload,'$.shift') ELSE '' END AS shift,CASE WHEN json_valid(payload) THEN json_extract(payload,'$.assignment') ELSE '' END AS assignment FROM recruit_ads WHERE account_hash=? ORDER BY updated_at DESC,draft_id LIMIT 100").bind(id).all();return json({ads:rows.results||[]});}
 const raw=await request.text();if(raw.length>40000)return json({error:"too large"},413);
 const d=JSON.parse(raw);const key=typeof d.id==="string"&&/^[a-f0-9]{64}$/.test(d.id)?d.id:null;
 if(d.action==="load"||d.action==="delete"){
 if(!key)return json({error:"invalid id"},400);
 if(d.action==="load"){const row=await env.AUTH_DB.prepare("SELECT payload,updated_at FROM recruit_ads WHERE account_hash=? AND draft_id=?").bind(id,key).first();return row?json({draft:JSON.parse(row.payload),updated_at:row.updated_at}):json({error:"not found"},404);}
 const result=await env.AUTH_DB.prepare("DELETE FROM recruit_ads WHERE account_hash=? AND draft_id=?").bind(id,key).run();return result.meta.changes?json({ok:true}):json({error:"not found"},404);
 }
 if(d.action!=="save"||(d.id!=null&&!key))return json({error:"invalid action"},400);
 const payload={};for(const k of draftFields){const v=d[k];if(typeof v!=="string"||v.length>(k==="body"?20000:k==="title"?100:500))return json({error:"invalid field"},400);payload[k]=v;}
 if(!payload.title.trim())return json({error:"title required"},400);
 if(!Array.isArray(d.cafes)||d.cafes.some(c=>!["쿠택몬","택배종사자모임"].includes(c)))return json({error:"invalid cafes"},400);
 payload.cafes=[...new Set(d.cafes)];const now=Date.now();
 if(key){const result=await env.AUTH_DB.prepare("UPDATE recruit_ads SET title=?,payload=?,updated_at=? WHERE account_hash=? AND draft_id=?").bind(payload.title,JSON.stringify(payload),now,id,key).run();return result.meta.changes?json({ok:true,id:key}):json({error:"not found"},404);}
 const newId=random();const result=await env.AUTH_DB.prepare("INSERT INTO recruit_ads(account_hash,draft_id,title,payload,updated_at) SELECT ?,?,?,?,? WHERE (SELECT COUNT(*) FROM recruit_ads WHERE account_hash=?)<100").bind(id,newId,payload.title,JSON.stringify(payload),now,id).run();return result.meta.changes?json({ok:true,id:newId}):json({error:"limit reached"},409);
 }catch{return json({error:"draft unavailable"},503);}
}
async function publishHistory(request,env){
 try{
 const id=await account(request,env);if(!id)return json({error:"login required"},401);
 const rows=await env.AUTH_DB.prepare("SELECT title,cafe,status,article_id,attempted_at FROM recruit_publish_history WHERE account_hash=? ORDER BY attempted_at DESC,event_id DESC LIMIT 100").bind(id).all();
 return json({history:rows.results||[]});
 }catch{return json({error:"history unavailable"},503);}
}
export async function onRequestGet({request,env,params}){
 const u=new URL(request.url);if(u.origin!==HOST)return json({error:"host"},403);
 const action=params.action;
 if(!env.NAVER_CLIENT_ID||!env.NAVER_CLIENT_SECRET||!env.AUTH_DB||!env.SESSION_ENCRYPTION_KEY||env.SESSION_ENCRYPTION_KEY.length<32)return json({error:"configuration",client:!!env.NAVER_CLIENT_ID,secret:!!env.NAVER_CLIENT_SECRET,db:!!env.AUTH_DB,key:!!env.SESSION_ENCRYPTION_KEY&&env.SESSION_ENCRYPTION_KEY.length>=32},503);
 if(action==="history")return publishHistory(request,env);
 if(action==="draft")return drafts(request,env,false);
 if(action==="company")return company(request,env,false);
 if(action==="session"){try{const sid=read(request,"recruit_session");const row=sid?await env.AUTH_DB.prepare("SELECT expires_at FROM auth_sessions WHERE session_hash=? AND expires_at>?").bind(await hash(sid),Date.now()).first():null;return json({authenticated:!!row});}catch{return json({authenticated:false,error:"session"},503);}}
 if(action==="login"){const state=random();const q=new URLSearchParams({response_type:"code",client_id:env.NAVER_CLIENT_ID,redirect_uri:CALLBACK,state});return redirect("https://nid.naver.com/oauth2.0/authorize?"+q,cookie("naver_state",state,600));}
 if(action!=="callback")return json({error:"not found"},404);
 const state=read(request,"naver_state"),code=u.searchParams.get("code");
 if(!state||state!==u.searchParams.get("state")||!code)return redirect(HOST+"/recruit.html?login=failed",cookie("naver_state","",0));
 try{
 const body=new URLSearchParams({grant_type:"authorization_code",client_id:env.NAVER_CLIENT_ID,client_secret:env.NAVER_CLIENT_SECRET,code,state,redirect_uri:CALLBACK});
 const res=await fetch("https://nid.naver.com/oauth2.0/token",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body});const token=await res.json();if(!res.ok||!token.access_token)throw Error("token");
 const profile=await fetch("https://openapi.naver.com/v1/nid/me",{headers:{Authorization:"Bearer "+token.access_token}});const data=await profile.json();if(!profile.ok||data.resultcode!=="00"||!data.response?.id)throw Error("profile");
 const ttl=Math.min(3600,Math.floor(Number(token.expires_in)));if(!Number.isFinite(ttl)||ttl<=0)throw Error("expiry");
 const sid=random(),id=await hash(sid),now=Date.now(),old=read(request,"recruit_session");
 await env.AUTH_DB.prepare("DELETE FROM auth_sessions WHERE expires_at<=? OR session_hash=?").bind(now,old?await hash(old):"").run();
 await env.AUTH_DB.prepare("INSERT INTO auth_sessions(session_hash,encrypted_token,created_at,expires_at) VALUES(?,?,?,?)").bind(id,await encrypt(token.access_token,env.SESSION_ENCRYPTION_KEY,id),now,now+ttl*1000).run();
 return redirect(HOST+"/recruit.html?login=ok",cookie("naver_state","",0),cookie("recruit_session",sid,ttl));
 }catch{return redirect(HOST+"/recruit.html?login=failed",cookie("naver_state","",0));}
}
export async function onRequestPost({request,env,params}){if(new URL(request.url).origin!==HOST||request.headers.get("Origin")!==HOST )return json({error:"forbidden"},403);if(params.action==="draft")return drafts(request,env,true);if(params.action==="company")return company(request,env,true);if(params.action!=="logout")return json({error:"forbidden"},403);try{const sid=read(request,"recruit_session");if(sid)await env.AUTH_DB.prepare("DELETE FROM auth_sessions WHERE session_hash=?").bind(await hash(sid)).run();return redirect(HOST+"/recruit.html",cookie("recruit_session","",0));}catch{return json({error:"logout failed"},503);}}
