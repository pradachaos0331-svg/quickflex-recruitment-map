const HOST="https://recruit-posting-test.cupick-c78.pages.dev";
const CALLBACK=HOST+"/api/naver/callback";
const headers={"Cache-Control":"no-store","Referrer-Policy":"no-referrer","X-Content-Type-Options":"nosniff"};
const redirect=(url,cookie)=>new Response(null,{status:303,headers:{...headers,Location:url,...(cookie?{"Set-Cookie":cookie}:{})}});
const stateCookie=(v,age)=>"__Host-naver_state="+v+"; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age="+age;
export async function onRequestGet({request,env,params}){
 const u=new URL(request.url);
 if(u.origin!==HOST)return new Response("Test host only",{status:403,headers});
 if(!env.NAVER_CLIENT_ID||!env.NAVER_CLIENT_SECRET)return new Response("인증 설정 확인\u000aNAVER_CLIENT_ID: "+(env.NAVER_CLIENT_ID?"등록됨":"누락")+"\u000aNAVER_CLIENT_SECRET: "+(env.NAVER_CLIENT_SECRET?"등록됨":"누락"),{status:503,headers:{...headers,"Content-Type":"text/plain; charset=utf-8"}});
 const action=params.action;
 if(action==="login"){
 const state=Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,"0")).join("");
 const q=new URLSearchParams({response_type:"code",client_id:env.NAVER_CLIENT_ID,redirect_uri:CALLBACK,state});
 return redirect("https://nid.naver.com/oauth2.0/authorize?"+q,stateCookie(state,600));
 }
 if(action!=="callback")return new Response("Not found",{status:404,headers});
 const state=request.headers.get("Cookie")?.match(/(?:^|;\s*)__Host-naver_state=([a-f0-9]{64})(?:;|$)/)?.[1];
 const code=u.searchParams.get("code");
 if(!state||state!==u.searchParams.get("state")||!code)return redirect(HOST+"/recruit.html?login=failed",stateCookie("",0));
 try{
 const body=new URLSearchParams({grant_type:"authorization_code",client_id:env.NAVER_CLIENT_ID,client_secret:env.NAVER_CLIENT_SECRET,code,state,redirect_uri:CALLBACK});
 const res=await fetch("https://nid.naver.com/oauth2.0/token",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body});
 const token=await res.json();
 if(!res.ok||!token.access_token)throw Error("token");
 const profile=await fetch("https://openapi.naver.com/v1/nid/me",{headers:{Authorization:"Bearer "+token.access_token}});
 const data=await profile.json();
 if(!profile.ok||data.resultcode!=="00"||!data.response?.id)throw Error("profile");
 return redirect(HOST+"/recruit.html?login=ok",stateCookie("",0));
 }catch{return redirect(HOST+"/recruit.html?login=failed",stateCookie("",0));}
}