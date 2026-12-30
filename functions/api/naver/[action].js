import {HOST,cookie,readCookie,random,hash,configured,createSession,verifiedSession,sessionError,sameSession} from "../../_lib/naver-session.js";
const CALLBACK=HOST+"/api/naver/callback";
const headers={"Cache-Control":"no-store","Referrer-Policy":"no-referrer","X-Content-Type-Options":"nosniff"};
const json=(v,status=200)=>new Response(JSON.stringify(v),{status,headers:{...headers,"Content-Type":"application/json; charset=utf-8"}});
function redirect(url,...cookies){const h=new Headers({...headers,Location:url});for(const c of cookies)h.append("Set-Cookie",c);return new Response(null,{status:303,headers:h});}
const clearLogin=()=>[cookie("naver_state","",0),cookie("naver_remember","",0)];
const fields=["company_name","representative","business_address","contact_phone","qualifications"];
async function company(request,env,write){
 try{
 const verified=await verifiedSession(request,env);if(verified.status!=="ok"){const e=sessionError(verified);return json({error:e.error},e.status);}
 if(write&&!sameSession(request,verified.session,true))return json({error:"session_changed"},409);
 const id=verified.account;
 if(!write){const profile=await env.AUTH_DB.prepare("SELECT company_name,representative,business_address,contact_phone,qualifications FROM company_profiles WHERE account_hash=?").bind(id).first();return json({profile:profile||null});}
 const data=await request.json();
 if(data.delete===true){await env.AUTH_DB.prepare("DELETE FROM company_profiles WHERE account_hash=?").bind(id).run();return json({ok:true});}
 const values=fields.map(k=>typeof data[k]==="string"?data[k].trim():"");
 if(values.some(v=>!v||v.length>500))return json({error:"invalid fields"},400);
 await env.AUTH_DB.prepare("INSERT INTO company_profiles(account_hash,company_name,representative,business_address,contact_phone,qualifications,updated_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(account_hash) DO UPDATE SET company_name=excluded.company_name,representative=excluded.representative,business_address=excluded.business_address,contact_phone=excluded.contact_phone,qualifications=excluded.qualifications,updated_at=excluded.updated_at").bind(id,...values,Date.now()).run();return json({ok:true});
 }catch{return json({error:"profile unavailable"},503);}
}


export async function onRequestGet({request,env,params}){
 const u=new URL(request.url);if(u.origin!==HOST)return json({error:"host"},403);
 const action=params.action;
 if(!configured(env))return json({error:"configuration"},503);
 if(action==="company")return company(request,env,false);
 if(action==="session"){
 const result=await verifiedSession(request,env),publishingEnabled=env.RECRUIT_PUBLISH_ENABLED==="true";
 if(result.status==="ok"){const s=result.session;return json({authenticated:true,publishingEnabled,remembered:!!s.data.remembered,expiresAt:s.expiresAt,sessionTag:s.tag});}
 const e=sessionError(result);
 if(e.status===503)return json({authenticated:null,publishingEnabled,error:e.error},503);
 return json({authenticated:false,publishingEnabled,reauthRequired:result.status==="rejected"});
 }
 if(action==="login"){
 const state=random();const q=new URLSearchParams({response_type:"code",client_id:env.NAVER_CLIENT_ID,redirect_uri:CALLBACK,state});
 if(u.searchParams.get("reauth")==="1")q.set("auth_type","reauthenticate");
 // Opt-in is bound to the random OAuth state (cannot carry to a different login).
 return redirect("https://nid.naver.com/oauth2.0/authorize?"+q,cookie("naver_state",state,600),cookie("naver_remember",u.searchParams.get("remember")==="1"?state:"",u.searchParams.get("remember")==="1"?600:0));
 }
 if(action!=="callback")return json({error:"not found"},404);
 const state=readCookie(request,"naver_state"),code=u.searchParams.get("code");
 if(!state||state!==u.searchParams.get("state")||!code)return redirect(HOST+"/recruit.html?login=failed",...clearLogin());
 try{
 const body=new URLSearchParams({grant_type:"authorization_code",client_id:env.NAVER_CLIENT_ID,client_secret:env.NAVER_CLIENT_SECRET,code,state,redirect_uri:CALLBACK});
 const res=await fetch("https://nid.naver.com/oauth2.0/token",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body,redirect:"error",signal:AbortSignal.timeout(12_000)});
 const token=await res.json();if(!res.ok||typeof token.access_token!=="string"||!token.access_token)throw Error("token");
 const profile=await fetch("https://openapi.naver.com/v1/nid/me",{headers:{Authorization:"Bearer "+token.access_token},redirect:"error",signal:AbortSignal.timeout(12_000)});
 const data=await profile.json();if(!profile.ok||data.resultcode!=="00"||typeof data.response?.id!=="string"||!data.response.id)throw Error("profile");
 const session=await createSession(env,token,data.response.id,readCookie(request,"naver_remember")===state,readCookie(request,"recruit_session"));
 return redirect(HOST+"/recruit.html?login=ok",...clearLogin(),cookie("recruit_session",session.sid,session.age));
 }catch{return redirect(HOST+"/recruit.html?login=failed",...clearLogin());}
}
export async function onRequestPost({request,env,params}){
 if(new URL(request.url).origin!==HOST||request.headers.get("Origin")!==HOST)return json({error:"forbidden"},403);
 if(!configured(env))return json({error:"configuration"},503);
 if(params.action==="company")return company(request,env,true);
 if(params.action!=="logout")return json({error:"forbidden"},403);
 try{
 const sid=readCookie(request,"recruit_session");
 if(sid)await env.AUTH_DB.prepare("DELETE FROM auth_sessions WHERE session_hash=?").bind(await hash(sid)).run();
 // Local session/refresh credentials are removed; no global NAVER account logout or consent revocation.
 return redirect(HOST+"/recruit.html",cookie("recruit_session","",0),...clearLogin());
 }catch{return json({error:"logout failed"},503);}
}
